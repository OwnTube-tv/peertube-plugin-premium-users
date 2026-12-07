import 'mocha'
import { deepEqual, rejects } from 'assert'
import type { PeerTubeHelpers, PluginSettingsManager } from '@peertube/peertube-types'
import type Stripe from 'stripe'
import { StripeWebhook } from './routes/stripe-webhook.js'
import type { Storage } from './storage.js'

const WEBSERVER_URL = 'https://peertube.example'
const USER_ID_FIELD = `${WEBSERVER_URL}-userId`
const DELETED_AT_FIELD = `${WEBSERVER_URL}-deletedAt`

const setup = (options: {
  metadata: Record<string, string>
  existingUserIds?: number[]
  userIdByEmail?: number
}) => {
  const updates: Array<{ id: string, metadata: unknown }> = []

  const stripe = {
    customers: {
      retrieve: async (id: string) =>
        Promise.resolve({ id, email: 'user@example.com', metadata: options.metadata }),
      update: async (id: string, params: { metadata: Record<string, string> }) => {
        updates.push({ id, metadata: params.metadata })

        return Promise.resolve({ id, metadata: params.metadata })
      }
    }
  }

  const noop = (): void => undefined
  const peertubeHelpers = {
    config: { getWebserverUrl: () => WEBSERVER_URL },
    logger: { debug: noop, error: noop, info: noop, warn: noop }
  }
  const storage = {
    userExists: async (id: number) => Promise.resolve((options.existingUserIds ?? []).includes(id)),
    getUserIdByEmail: async () => Promise.resolve(options.userIdByEmail)
  }

  const webhook = new StripeWebhook(
    peertubeHelpers as unknown as PeerTubeHelpers,
    storage as unknown as Storage,
    {} as unknown as PluginSettingsManager
  )
  webhook.stripe = stripe as unknown as Stripe

  // normalizeUser is private: it's the step that decides which Peertube user a Stripe customer belongs to
  const { normalizeUser } = webhook as unknown as {
    normalizeUser: (session: { customer: string }) => Promise<void>
  }

  return { normalize: async () => { await normalizeUser({ customer: 'cus_1' }) }, updates }
}

describe('StripeWebhook', () => {
  describe('normalizeUser', () => {
    it('keeps the customer of an existing user as is', async () => {
      const { normalize, updates } = setup({ metadata: { [USER_ID_FIELD]: '2' }, existingUserIds: [2] })

      await normalize()

      deepEqual(updates, [])
    })

    it('links a customer without a user id to the user with the same email', async () => {
      const { normalize, updates } = setup({ metadata: {}, userIdByEmail: 2 })

      await normalize()

      deepEqual(updates, [{ id: 'cus_1', metadata: { [USER_ID_FIELD]: 2, [DELETED_AT_FIELD]: '' } }])
    })

    it('links the customer of a removed user to the user with the same email', async () => {
      const { normalize, updates } = setup({
        metadata: { [USER_ID_FIELD]: '1' },
        existingUserIds: [2],
        userIdByEmail: 2
      })

      await normalize()

      deepEqual(updates, [{ id: 'cus_1', metadata: { [USER_ID_FIELD]: 2, [DELETED_AT_FIELD]: '' } }])
    })

    it('fails when the user is removed and no user has the customer email', async () => {
      const { normalize, updates } = setup({ metadata: { [USER_ID_FIELD]: '1' }, existingUserIds: [2] })

      await rejects(normalize(), /doesn't exist/)
      deepEqual(updates, [])
    })
  })
})
