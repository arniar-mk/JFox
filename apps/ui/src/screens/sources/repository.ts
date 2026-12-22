import { ApiError, type Api } from '../../data/api';
import type {
  Capabilities,
  PluginPreview,
  RepositoryCheck,
  RepositoryPreview,
  RepositoryProblem,
} from '../../data/types';
import { listAddresses, readAddress } from './logic';

/**
 * Why an address gives nothing to install: a reason of the `Api`; `invalid`
 * (the text is not an address), `insecure` (http) or `port` (one is given),
 * which the backend refuses; `no-list` (a GitHub repository without a list
 * of sources in any of the usual places); or `failed` (the check itself did
 * not go through: no verdict on the address).
 */
export type CheckProblem = RepositoryProblem | 'invalid' | 'insecure' | 'port' | 'no-list' | 'failed';

export type CheckOutcome =
  | Extract<RepositoryCheck, { status: 'ok' }>
  | { readonly status: 'problem'; readonly problem: CheckProblem; readonly requires: string | null };

const problem = (reason: CheckProblem): CheckOutcome => ({ status: 'problem', problem: reason, requires: null });

/**
 * Looks into the repository at what the user typed. Installs nothing and
 * never rejects: what went wrong is part of the outcome. The address is
 * tidied first (`plugins.example/list` is taken as https), and one the
 * backend would refuse (credentials, http, a port) never leaves the screen.
 * Of a GitHub repository's page, each place its list may be in is tried.
 */
export async function checkRepository(api: Pick<Api, 'inspectRepository'>, text: string): Promise<CheckOutcome> {
  const read = readAddress(text);
  if ('problem' in read) return problem(read.problem);
  const addresses = listAddresses(read.address);
  try {
    for (const address of addresses) {
      const check = await api.inspectRepository(address);
      const nothingThere =
        check.status === 'problem' && (check.problem === 'unreachable' || check.problem === 'unreadable');
      if (!nothingThere || addresses.length === 1) return check;
    }
    return problem('no-list');
  } catch (error) {
    return problem(error instanceof ApiError && error.code === 'invalid' ? 'invalid' : 'failed');
  }
}

/**
 * A plugin, new or a newer version of one installed, that would load its
 * site in a browser page while this build cannot (`browserSources`): it is
 * listed, and held back.
 */
export function heldBack(plugin: PluginPreview, capabilities: Pick<Capabilities, 'browserSources'>): boolean {
  return (
    (plugin.state === 'new' || plugin.state === 'update') &&
    !capabilities.browserSources &&
    plugin.permissions.includes('browser')
  );
}

/** The plugins of a checked repository that confirming would install or update. */
export function installable(
  repository: RepositoryPreview,
  capabilities: Pick<Capabilities, 'browserSources'>,
): string[] {
  return repository.plugins
    .filter((plugin) => (plugin.state === 'new' || plugin.state === 'update') && !heldBack(plugin, capabilities))
    .map((plugin) => plugin.id);
}

/** A video plugin that provides no streams: it would be a video source that plays nothing. */
const playsNothing = (plugin: PluginPreview) => plugin.role === 'video' && !plugin.provides.includes('streams');

/**
 * The plugins chosen when the confirmation opens: every one that can go in,
 * but a video plugin that plays nothing, which the user may still choose.
 */
export function chosenAtFirst(
  repository: RepositoryPreview,
  capabilities: Pick<Capabilities, 'browserSources'>,
): string[] {
  const offered = installable(repository, capabilities);
  return repository.plugins
    .filter((plugin) => offered.includes(plugin.id) && !playsNothing(plugin))
    .map((plugin) => plugin.id);
}

/**
 * What confirming does: the plugins it installs or updates (those of
 * `chosen` that can go in, in the repository's order), and whether every
 * one of them is an update.
 */
export function confirmation(
  repository: RepositoryPreview,
  capabilities: Pick<Capabilities, 'browserSources'>,
  chosen: readonly string[],
): { readonly ids: readonly string[]; readonly update: boolean } {
  const ids = installable(repository, capabilities).filter((id) => chosen.includes(id));
  const update =
    ids.length > 0 && repository.plugins.every((plugin) => !ids.includes(plugin.id) || plugin.state === 'update');
  return { ids, update };
}
