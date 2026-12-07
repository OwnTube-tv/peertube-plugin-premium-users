import type { VideoDetails } from '@peertube/peertube-types'
import type { RegisterClientOptions } from '@peertube/peertube-types/client'
import { VIDEO_FIELD_IS_REPLACED } from '../shared/constants'

export async function register ({
  registerHook,
  peertubeHelpers,
  router
}: RegisterClientOptions): Promise<void> {
  // The hook also runs when a live changes state, the user should only be asked once per video
  let askedForVideoUuid: string | undefined

  registerHook({
    target: 'filter:api.video-watch.video.get.result',
    handler: async (video: VideoDetails) => {
      // Videos without plugin data, and premium videos the viewer is allowed to see, pass through
      const isReplaced = video.pluginData?.[VIDEO_FIELD_IS_REPLACED] === 'true'

      if (!isReplaced || peertubeHelpers.isLoggedIn() || askedForVideoUuid === video.uuid) {
        return video
      }

      askedForVideoUuid = video.uuid

      peertubeHelpers.showModal({
        title: await peertubeHelpers.translate('You have to login to see this video'),
        content: await peertubeHelpers.translate(
          'In order to see this video you have to be a premium user. Login to verify your account.'
        ),
        // The replacement video is still there to watch
        close: true,
        confirm: {
          action: () => {
            void router.navigateByUrl('/signup?redirect=/my-account/p/premium')
          },
          value: await peertubeHelpers.translate('Create an account')
        },
        cancel: {
          action: () => {
            void router.navigateByUrl('/login')
          },
          value: await peertubeHelpers.translate('Login')
        }
      })

      return video
    }
  })
}
