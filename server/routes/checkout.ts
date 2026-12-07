import express from 'express'
import Stripe from 'stripe'
import { Storage } from '../storage'
import { SETTING_STRIPE_API_KEY } from '../../shared/constants'
import {
  MUserDefault,
  type PeerTubeHelpers,
  type PluginSettingsManager
} from '@peertube/peertube-types'
import { getStripeCustomerMetadataFieldNames, pickStripeCustomer, resolvePriceSettings } from '../utils'

export class CheckoutRoute {
  peertubeHelpers: PeerTubeHelpers
  settingsManager: PluginSettingsManager
  storage: Storage
  stripe: Stripe | null = null

  constructor (
    peertubeHelpers: PeerTubeHelpers,
    settingsManager: PluginSettingsManager,
    storage: Storage
  ) {
    this.peertubeHelpers = peertubeHelpers
    this.settingsManager = settingsManager
    this.storage = storage
  }

  private async getStripe (): Promise<Stripe> {
    if (this.stripe) {
      return this.stripe
    }

    const stripeApiKey = await this.settingsManager.getSetting(SETTING_STRIPE_API_KEY) as string
    this.stripe = new Stripe(stripeApiKey)

    return this.stripe
  }

  post = async (req: express.Request, res: express.Response): Promise<void> => {
    const baseUrl = this.peertubeHelpers.config.getWebserverUrl()
    const stripe = await this.getStripe()
    const user = await this.peertubeHelpers.user.getAuthUser(res) as MUserDefault | undefined

    if (!user) {
      res.status(401).json({})
      return
    }

    const { allowPromotionCodes, priceId } = req.body

    // The coupon/trial configuration is resolved server side from the plugin
    // settings — the client only picks the price.
    const { couponId, trialDays } = await resolvePriceSettings(this.settingsManager, priceId)

    const customerRes = await stripe.customers.search({
      query: `email:"${user.email}"`
    })
    const fieldNames = getStripeCustomerMetadataFieldNames(this.peertubeHelpers)
    const picked = await pickStripeCustomer({
      customers: customerRes.data,
      userId: user.id,
      userIdFieldName: fieldNames.userId,
      userExists: this.storage.userExists
    })
    let customer = picked?.customer

    if (customer && picked?.shouldLink) {
      /*
       * The Stripe customer isn't connected with an existing Peertube user:
       * it was created outside of Peertube, or its user was premium and then deleted their Peertube user.
       * Update the metadata to point to the current Peertube user.
       */
      this.peertubeHelpers.logger.debug('Will link Stripe customer ' + customer.id + ' to Peertube user id.')

      try {
        customer = await stripe.customers.update(customer.id, {
          metadata: {
            [fieldNames.userId]: user.id,
            [fieldNames.deletedAt]: ''
          }
        })
      } catch (err) {
        this.peertubeHelpers.logger.error('Failed to link Stripe customer to Peertube user', { err })

        res.status(500).json({})
        return
      }
    }

    if (!customer) {
      this.peertubeHelpers.logger.debug('No customer found, will create one with email ' + user.email)

      try {
        customer = await stripe.customers.create({
          email: user.email,
          name: user.username,
          metadata: {
            [fieldNames.userId]: user.id
          }
        })
      } catch (err) {
        this.peertubeHelpers.logger.error('Failed to create customer', { err })
      }
    }

    this.peertubeHelpers.logger.debug('Will create a checkout with customer', { customer })

    try {
      const session = await stripe.checkout.sessions.create({
        billing_address_collection: 'auto',
        customer: customer?.id,
        line_items: [
          {
            price: priceId,
            quantity: 1
          }
        ],
        mode: 'subscription',
        success_url: `${baseUrl}/my-account/p/premium?checkout_status=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${baseUrl}/my-account/p/premium?checkout_status=canceled`,
        ...(trialDays
          ? {
            subscription_data: {
              trial_period_days: trialDays
            }
          }
          : {}),
        ...((!couponId || allowPromotionCodes)
          ? {
            allow_promotion_codes: true
          }
          : {
            discounts: [
              {
                coupon: couponId
              }
            ]
          })
      })

      res.json({
        checkoutUrl: session.url
      })
    } catch (err) {
      this.peertubeHelpers.logger.error('Failed to create checkout session', { err })

      res.status(500).json({})
    }
  }
}
