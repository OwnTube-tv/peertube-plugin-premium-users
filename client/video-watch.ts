import { VideoDetails } from "@peertube/peertube-types";
import { RegisterClientOptions } from "@peertube/peertube-types/client";
import { VIDEO_FIELD_IS_PREMIUM_CONTENT } from "../shared/constants";

export async function register ({
  registerHook,
  peertubeHelpers,
  router
}: RegisterClientOptions) {
    registerHook({
        target: 'filter:api.video-watch.video.get.result',
        handler: async (video: VideoDetails) => {
            if (video.pluginData[VIDEO_FIELD_IS_PREMIUM_CONTENT] === 'true') {
                if (!peertubeHelpers.isLoggedIn()) {
                    peertubeHelpers.showModal({
                        title: await peertubeHelpers.translate('You have to login to see this video'),
                        content: await peertubeHelpers.translate('In order to see this video you have to be a premium user. Login to verify your account.'),
                        confirm: {
                            action: () => {
                                router.navigateByUrl('/signup')
                            },
                            value: await peertubeHelpers.translate('Create an account')
                        },
                        cancel: {
                            action: () => {
                                router.navigateByUrl('/login')
                            },
                            value: await peertubeHelpers.translate('Login')
                        }
                    })
                }
            }

            return video
        }
    })
}