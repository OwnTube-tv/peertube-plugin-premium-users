import 'mocha'
import { deepEqual, equal } from 'assert'
import type { PeerTubeHelpers, PluginSettingsManager } from '@peertube/peertube-types'
import type { Request, Response } from 'express'
import type Stripe from 'stripe'
import { CheckoutRoute } from './routes/checkout.js'
import type { Storage } from './storage.js'

const WEBSERVER_URL = 'https://peertube.example'
const USER_ID_FIELD = `${WEBSERVER_URL}-userId`
const DELETED_AT_FIELD = `${WEBSERVER_URL}-deletedAt`
const USER = { id: 2, email: 'user@example.com', username: 'user' }

interface FakeCustomer { id: string, metadata: Record<string, string> }

const setup = (options: { customers: FakeCustomer[], existingUserIds?: number[], failUpdate?: boolean }) => {
  const calls = {
    updates: [] as Array<{ id: string, metadata: unknown }>,
    creates: [] as Array<{ metadata: unknown }>,
    sessions: [] as Array<{ customer: unknown }>
  }

  const stripe = {
    customers: {
      search: async () => Promise.resolve({ data: options.customers }),
      update: async (id: string, params: { metadata: Record<string, string> }) => {
        calls.updates.push({ id, metadata: params.metadata })

        if (options.failUpdate) throw new Error('Stripe is unavailable')

        return Promise.resolve({ id, metadata: params.metadata })
      },
      create: async (params: { metadata: Record<string, string> }) => {
        calls.creates.push({ metadata: params.metadata })

        return Promise.resolve({ id: 'cus_new', metadata: params.metadata })
      }
    },
    checkout: {
      sessions: {
        create: async (params: { customer: string }) => {
          calls.sessions.push({ customer: params.customer })

          return Promise.resolve({ url: 'https://checkout.example/session' })
        }
      }
    }
  }

  const noop = (): void => undefined
  const peertubeHelpers = {
    config: { getWebserverUrl: () => WEBSERVER_URL },
    logger: { debug: noop, error: noop, info: noop, warn: noop },
    user: { getAuthUser: async () => Promise.resolve(USER) }
  }
  const settingsManager = { getSetting: async () => Promise.resolve(undefined) }
  const storage = {
    userExists: async (id: number) => Promise.resolve((options.existingUserIds ?? []).includes(id))
  }

  const route = new CheckoutRoute(
    peertubeHelpers as unknown as PeerTubeHelpers,
    settingsManager as unknown as PluginSettingsManager,
    storage as unknown as Storage
  )
  route.stripe = stripe as unknown as Stripe

  const response = { statusCode: 200, body: undefined as unknown }
  const res = {
    status: (code: number) => {
      response.statusCode = code

      return res
    },
    json: (body: unknown) => {
      response.body = body

      return res
    }
  }

  const post = async (): Promise<void> => {
    await route.post({ body: { priceId: 'price_1' } } as unknown as Request, res as unknown as Response)
  }

  return { calls, post, response }
}

describe('CheckoutRoute', () => {
  it('uses the customer linked to the user without updating it', async () => {
    const { calls, post, response } = setup({
      customers: [{ id: 'cus_own', metadata: { [USER_ID_FIELD]: '2' } }],
      existingUserIds: [2]
    })

    await post()

    deepEqual(calls.updates, [])
    deepEqual(calls.creates, [])
    deepEqual(calls.sessions, [{ customer: 'cus_own' }])
    deepEqual(response.body, { checkoutUrl: 'https://checkout.example/session' })
  })

  it('links the customer of a removed user and clears its deleted marker', async () => {
    const { calls, post } = setup({
      customers: [{ id: 'cus_stale', metadata: { [USER_ID_FIELD]: '1', [DELETED_AT_FIELD]: '2024-01-01' } }],
      existingUserIds: [2]
    })

    await post()

    deepEqual(calls.updates, [{ id: 'cus_stale', metadata: { [USER_ID_FIELD]: 2, [DELETED_AT_FIELD]: '' } }])
    deepEqual(calls.creates, [])
    deepEqual(calls.sessions, [{ customer: 'cus_stale' }])
  })

  it('links a customer created outside of Peertube, once', async () => {
    const { calls, post } = setup({ customers: [{ id: 'cus_outside', metadata: {} }], existingUserIds: [2] })

    await post()

    equal(calls.updates.length, 1)
    equal(calls.updates[0].id, 'cus_outside')
    deepEqual(calls.sessions, [{ customer: 'cus_outside' }])
  })

  it('never touches the customer of another existing user and creates a new one', async () => {
    const { calls, post } = setup({
      customers: [{ id: 'cus_other', metadata: { [USER_ID_FIELD]: '1' } }],
      existingUserIds: [1, 2]
    })

    await post()

    deepEqual(calls.updates, [])
    deepEqual(calls.creates, [{ metadata: { [USER_ID_FIELD]: 2 } }])
    deepEqual(calls.sessions, [{ customer: 'cus_new' }])
  })

  it('responds 500 without a checkout session when the customer cannot be linked', async () => {
    const { calls, post, response } = setup({
      customers: [{ id: 'cus_stale', metadata: { [USER_ID_FIELD]: '1' } }],
      existingUserIds: [2],
      failUpdate: true
    })

    await post()

    equal(response.statusCode, 500)
    deepEqual(calls.sessions, [])
  })
})
