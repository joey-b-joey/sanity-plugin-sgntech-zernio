import {definePlugin} from 'sanity'

import {createSendAction} from './actions/sendToZernio'
import {ZernioIcon} from './components/ZernioIcon'
import {ZernioTool} from './components/ZernioTool'
import {
  createSettingsType,
  createSocialPostType,
  type SocialPostTypeOptions,
} from './schema/socialPost'
import {createTemplateType} from './schema/template'

/**
 * The document types this plugin registers, for a Studio that wants to keep
 * them out of its desk structure — everything about them is done in the tool.
 *
 * ```ts
 * structureTool({
 *   structure: (S) =>
 *     S.list().title('Content').items(
 *       S.documentTypeListItems().filter(
 *         (item) => !zernioTypeNames().includes(item.getId() ?? ''),
 *       ),
 *     ),
 * })
 * ```
 *
 * @public
 */
export function zernioTypeNames(config: ZernioConfig | void = {}): string[] {
  const options = config || {}
  return [
    options.name ?? 'socialPost',
    options.templateType ?? 'zernioTemplate',
    'zernio.settings',
  ]
}

/**
 * Configuration for {@link zernio}.
 *
 * @public
 */
export interface ZernioConfig extends SocialPostTypeOptions {
  /** Title of the tool in the Studio navigation. Defaults to `Zernio`. */
  toolTitle?: string
  /** Label of the template document type. Defaults to `Post template`. */
  templateTitle?: string
  /** Register the document action that sends a post. Defaults to `true`. */
  documentAction?: boolean
  /**
   * Send every Zernio call through this server instead of storing an API key in
   * the dataset. See {@link ZernioConnection}.
   */
  proxyUrl?: string
}

/**
 * Plan, preview and publish Instagram and Facebook posts from inside Sanity
 * Studio, through the Zernio API.
 *
 * Posts are documents, so they get drafts, version history, roles and a
 * reference to whatever they are about. The tool adds the cockpit: a calendar,
 * a filtered list, previews in the geometry of each post type, and a settings
 * panel for the API key, profiles and connected accounts.
 *
 * ```ts
 * import {defineConfig} from 'sanity'
 * import {zernio} from 'sanity-plugin-sgntech-zernio'
 *
 * export default defineConfig({
 *   plugins: [zernio({relatedTypes: ['post', 'release'], timezone: 'Europe/Berlin'})],
 * })
 * ```
 *
 * The API key is stored in the dataset. Everyone who can read the dataset can
 * use it — see the readme before deciding which key to put in.
 *
 * @public
 */
export const zernio = definePlugin<ZernioConfig | void>((config) => {
  const options = config || {}
  const documentType = options.name ?? 'socialPost'
  const templateType = options.templateType ?? 'zernioTemplate'
  const hidden = zernioTypeNames(options)

  return {
    name: 'sanity-plugin-sgntech-zernio',

    schema: {
      types: [
        createSocialPostType(options),
        createTemplateType({name: templateType, title: options.templateTitle}),
        createSettingsType(),
      ],
    },

    tools: [
      {
        name: 'zernio',
        title: options.toolTitle ?? 'Zernio',
        icon: ZernioIcon,
        component: ZernioTool,
        options: {documentType, templateType, proxyUrl: options.proxyUrl},
      },
    ],

    document: {
      // Everything about these types happens in the tool, so they are kept out
      // of the global create menu.
      newDocumentOptions: (previous) =>
        previous.filter((item) => !hidden.includes(item.templateId ?? '')),

      actions: (previous, context) => {
        if (options.documentAction === false) return previous
        if (context.schemaType !== documentType) return previous
        return [...previous, createSendAction(documentType, {proxyUrl: options.proxyUrl})]
      },
    },
  }
})

export {
  createSocialPostType,
  createSettingsType,
  type SocialPostTypeOptions,
} from './schema/socialPost'
export {ZernioTool, type ZernioToolProps} from './components/ZernioTool'
export {MediaEditor} from './components/MediaEditor'
export {TemplatePanel} from './components/TemplatePanel'
export {
  Chip,
  EmptyState,
  Field,
  Label,
  Section,
  Segmented,
  StatusPill,
  Toolbar,
  STATUS_TONE,
} from './components/ui'
export {ensureZernioStyles} from './components/styles'
export {TemplateBar} from './components/TemplateBar'
export {createTemplateInput, TemplateInput} from './components/TemplateInput'
export {createTemplateType, type TemplateTypeOptions} from './schema/template'
export {
  applyTemplate,
  fillPlaceholders,
  hashtagLine,
  templateContext,
  type TemplateContext,
  type TemplatePart,
  type TemplateValue,
} from './lib/templates'
export {Composer} from './components/Composer'
export {PostPreview} from './components/PostPreview'
export {PlatformFrame, type PlatformFrameProps} from './components/PlatformFrame'
export {PostDetail} from './components/PostDetail'
export {PostPreviewInput} from './components/PostPreviewInput'
export {PlatformIcon} from './components/PlatformIcon'
export {RemotePostGrid} from './components/RemotePostGrid'
export {ZernioClient, ZernioError, postPayload, ZERNIO_BASE_URL} from './lib/client'
export {createZernioClient, usesProxy, type ZernioConnection} from './lib/connection'
export {studioToken} from './lib/studioToken'
export {
  ZernioConnectionContext,
  useZernioClient,
  useZernioConnection,
  useZernioSettings,
} from './hooks/useZernio'
export type {ZernioClientOptions} from './lib/client'
export {isPending, refreshStatus, sendPost, type SendOutcome} from './lib/send'
export {
  canSend,
  platformsOf,
  rulesFor,
  usableMedia,
  validatePost,
  type KindRules,
} from './lib/rules'
export {
  baseRect,
  cropFromView,
  effectiveAspect,
  rectParam,
  SAFE_ZONES,
  viewFromCrop,
  type CropView,
  type Dimensions,
  type ImageCrop,
  type SafeZone,
} from './lib/crop'
export {
  assetUrlFromRef,
  coverUrl,
  deliveryUrl,
  isVideo,
  KIND_GEOMETRY,
  mediaItemsFor,
  mediaType,
  resolveMedia,
  toStoredMedia,
  willBeCropped,
  type AssetSource,
  type ZernioMediaItem,
} from './lib/media'
export {
  dayOf,
  monthGrid,
  moveToDay,
  postsByDay,
  remoteByDay,
  remoteTimeLabel,
  timeLabel,
  weekGrid,
  type CalendarDay,
} from './lib/calendar'
export {
  cacheAccounts,
  clearSetting,
  keyWarning,
  readSettings,
  SETTINGS_ID,
  SETTINGS_TYPE,
  writeSettings,
} from './lib/settings'
export type {
  CachedAccount,
  PostKind,
  PostStatus,
  PublishResult,
  RemotePost,
  SocialMediaItem,
  SocialPostValue,
  SocialTarget,
  ValidationIssue,
  ZernioAccount,
  ZernioPlatform,
  ZernioProfile,
  ZernioSettings,
} from './lib/types'
