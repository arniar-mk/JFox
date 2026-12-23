import type {
  ContentKind,
  PluginPreview,
  PluginRejection,
  Source,
  SourceCapability,
  SourcePermission,
  SourceRole,
} from '../../data/types';
import { t, tKind } from '../../i18n';
import { formatAgo, formatList, spaceBefore } from '../../i18n/format';
import { shortVersion, type RowStatus } from './logic';
import type { CheckProblem } from './repository';

/* The words of this screen: every one of them comes from messages.ts. */

const PROBLEMS = {
  unreachable: 'sources.problem.unreachable',
  timeout: 'sources.problem.timeout',
  blocked: 'sources.problem.blocked',
  outdated: 'sources.problem.outdated',
  unsupported: 'sources.problem.unsupported',
} as const;

/**
 * The state line of a row: `正常，12 分钟前检查过`, `出错，连不上站点`.
 * `verifyElsewhere`: the verification window exists, on the computer, and
 * this client is not it; a source that needs it then says where that is done.
 */
export function describeStatus(source: Source, status: RowStatus, now: number, verifyElsewhere: boolean): string {
  switch (status) {
    case 'disabled':
      return t('sources.state.disabled');
    case 'checking':
      return t('sources.state.checking');
    case 'verifying':
      return t('sources.state.verifying');
    case 'needs-verification':
      return t(verifyElsewhere ? 'sources.state.needsVerificationElsewhere' : 'sources.state.needsVerification');
    case 'error':
      return source.problem
        ? t('sources.state.errorBecause', { reason: t(PROBLEMS[source.problem]) })
        : t('sources.state.error');
    case 'unknown':
      // Checked, and nothing could be asked of its site (nothing it knows to look up yet): not known to work.
      return source.checkedAt
        ? t('sources.state.unknownChecked', { when: spaceBefore(formatAgo(source.checkedAt, now)) })
        : t('sources.state.unknown');
    case 'ok':
      return source.checkedAt
        ? t('sources.state.okChecked', { when: spaceBefore(formatAgo(source.checkedAt, now)) })
        : t('sources.state.ok');
  }
}

function describeCapability(capability: SourceCapability, kind: ContentKind): string {
  switch (capability) {
    case 'streams':
      return t('sources.provides.streams');
    case 'cast':
      return tKind('meta.cast', kind);
    case 'series':
      return t('meta.series');
    case 'stills':
      return t('sources.provides.stills');
    case 'charts':
      return t('sources.provides.charts');
    case 'codes':
      return t('sources.provides.codes');
  }
}

/** `演员、系列、样张、榜单`: what a metadata source supplies. */
export function describeProvides(provides: readonly SourceCapability[], kind: ContentKind): string {
  return formatList(provides.map((capability) => describeCapability(capability, kind)));
}

/** What one source is. */
export function describeRole(role: SourceRole): string {
  return t(role === 'video' ? 'sources.role.video' : 'sources.role.metadata');
}

const PERMISSIONS = {
  verification: 'sources.permission.verification',
  session: 'sources.permission.session',
  storage: 'sources.permission.storage',
  browser: 'sources.permission.browser',
} as const;

/** `打开验证窗口、保存验证结果`, or `无`. */
export function describePermissions(permissions: readonly SourcePermission[]): string {
  if (permissions.length === 0) return t('sources.install.noPermissions');
  return formatList(permissions.map((permission) => t(PERMISSIONS[permission])));
}

/** What to say under the address field when a check gives nothing to install. `hint` is not a failure. */
export function describeCheckProblem(
  problem: CheckProblem,
  requires: string | null,
): { tone: 'error' | 'hint'; text: string } {
  switch (problem) {
    case 'invalid':
      return { tone: 'error', text: t('sources.add.error.invalid') };
    case 'insecure':
      return { tone: 'error', text: t('sources.add.error.insecure') };
    case 'port':
      return { tone: 'error', text: t('sources.add.error.port') };
    case 'unreachable':
      return { tone: 'error', text: t('sources.add.error.unreachable') };
    case 'no-list':
      return { tone: 'error', text: t('sources.add.error.noList') };
    case 'unreadable':
      return { tone: 'error', text: t('sources.add.error.unreadable') };
    case 'too-large':
      return { tone: 'error', text: t('sources.add.error.tooLarge') };
    case 'hash-mismatch':
      return { tone: 'error', text: t('sources.add.error.hash') };
    case 'incompatible':
      return {
        tone: 'error',
        text: requires
          ? t('sources.add.error.requires', { version: shortVersion(requires) })
          : t('sources.add.error.incompatible'),
      };
    case 'empty':
      return { tone: 'error', text: t('sources.add.error.empty') };
    case 'installed':
      return { tone: 'hint', text: t('sources.add.installed') };
    case 'failed':
      return { tone: 'error', text: t('sources.add.error.unknown') };
  }
}

/**
 * The install dialog's question: `安装这 3 个来源？`, `更新这个来源？`, for
 * the `count` plugins chosen of the `offered` ones that can go in; with none
 * chosen, to choose; with none offered, that there is nothing to install.
 */
export function describeConfirmation(count: number, update: boolean, offered: number): string {
  if (count === 0) return t(offered === 0 ? 'sources.install.titleNone' : 'sources.install.titleChoose');
  if (update) return count === 1 ? t('sources.install.titleUpdate') : t('sources.install.titleUpdates', { n: count });
  return count === 1 ? t('sources.install.titleOne') : t('sources.install.title', { n: count });
}

/**
 * Why a plugin that is listed stays out, in a few words about that plugin;
 * `null` for one that can go in. `held`: it needs a way of loading its site
 * this build has not. An incompatible plugin without a version to name (the
 * desktop backend names none) needs a newer JFox all the same.
 */
export function describeLeftOut(plugin: PluginPreview, held: boolean): string | null {
  if (held) return t('sources.install.unsupported');
  switch (plugin.state) {
    case 'installed':
      return t('sources.install.installed');
    case 'incompatible':
      return plugin.requires
        ? t('sources.install.requires', { version: shortVersion(plugin.requires) })
        : t('sources.install.unsupported');
    case 'rejected':
      return describeRejection(plugin.rejection);
    case 'new':
    case 'update':
      return null;
  }
}

/** Why a plugin cannot be installed from this repository. */
export function describeRejection(rejection: PluginRejection | null): string {
  return t(rejection === 'other-repository' ? 'sources.install.otherRepository' : 'sources.install.rejected');
}
