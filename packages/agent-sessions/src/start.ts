import { Refusal, Unsupported } from "./errors"
import type { StartSpec } from "./types"

/** What start_session checks before anything is sent. */

/** A failure the assistant can act on: answered as a tool error. */
export class StartRefusal extends Refusal {
  override name = "StartRefusal"
}

/** owner/name on GitHub. */
export const GITHUB_REPO =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/
/** A cloud environment's (or a self-hosted pool's) id, as list_environments answers them. */
export const ENVIRONMENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/
/** A branch name, conservatively. */
export const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/
/** A model's id as list_models answers them: no spaces or control characters. */
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/

function checkTask(task: string): void {
  if (task.trim() === "")
    throw new StartRefusal("task is the first message: say what to do.")
}

/**
 * A repository, a branch and a task that is not blank. The task is a JSON
 * message, so a leading / or ! is nothing special.
 */
export function checkStart(
  repo: string,
  task: string,
  branch: string | undefined,
): void {
  checkTask(task)
  if (!GITHUB_REPO.test(repo))
    throw new StartRefusal("repo is a GitHub repository, as owner/name.")
  if (branch !== undefined && !BRANCH.test(branch))
    throw new StartRefusal("branch is a branch name, like main.")
}

/** The most extra repositories a session starts with. */
export const MAX_EXTRA_REPOS = 10

/**
 * The repositories a session starts with: the main one first, on its
 * branch, then each extra one on its default branch, without repeats
 * (GitHub names are compared without case).
 */
export function startRepos(
  repo: string,
  branch: string | undefined,
  extra: string[],
  max = MAX_EXTRA_REPOS,
): { repo: string; branch?: string }[] {
  if (extra.length > max)
    throw max === 0
      ? new Unsupported(
          "This provider starts a session on one repository: leave extra_repos empty.",
        )
      : new StartRefusal(`extra_repos takes at most ${max} repositories.`)
  const seen = new Set([repo.toLowerCase()])
  const repos: { repo: string; branch?: string }[] = [
    { repo, ...(branch !== undefined ? { branch } : {}) },
  ]
  for (const r of extra) {
    if (!GITHUB_REPO.test(r))
      throw new StartRefusal(
        `extra_repos holds GitHub repositories as owner/name: ${JSON.stringify(r).slice(0, 80)} is not one.`,
      )
    if (seen.has(r.toLowerCase())) continue
    seen.add(r.toLowerCase())
    repos.push({ repo: r })
  }
  return repos
}

/** A title from the task: its first words on one line. */
export function taskTitle(task: string): string {
  return task.replace(/\s+/g, " ").trim().slice(0, 75)
}

/** The repositories of a start, with the task checked; none without a repo. */
function askedRepos(
  asked: Parameters<typeof startSpec>[0],
  task: string,
): StartSpec["repos"] {
  const { repo, extraRepos = [] } = asked
  if (repo === undefined && asked.optionalRepo) {
    checkTask(task)
    if (asked.branch !== undefined)
      throw new StartRefusal(
        "branch is a branch of repo: give repo too, or leave branch out.",
      )
    if (extraRepos.length > 0)
      throw new StartRefusal(
        "extra_repos come beside repo: give repo too, or leave extra_repos out.",
      )
    return []
  }
  const branch =
    asked.branch ?? (asked.providerDefaultBranch ? undefined : "main")
  // Without the capability a missing repo is refused as a malformed one is.
  checkStart(repo ?? "", task, branch)
  return startRepos(repo ?? "", branch, extraRepos, asked.maxExtraRepos)
}

/** A start as a caller asks for it, checked and made ready to send. */
export function startSpec(asked: {
  /** Left out only with optionalRepo: a session without a repository. */
  repo?: string
  task: string
  branch?: string
  extraRepos?: string[]
  title?: string
  connectors?: boolean
  minimal?: boolean
  environmentId?: string
  model?: string
  /** The most extra repositories the provider takes. */
  maxExtraRepos?: number
  /** Preserve an omitted branch so the provider can choose its repository default. */
  providerDefaultBranch?: boolean
  /** The provider starts sessions without a repository too. */
  optionalRepo?: boolean
}): StartSpec {
  const task = asked.task.trim()
  const repos = askedRepos(asked, task)
  const { environmentId, model } = asked
  if (environmentId !== undefined && !ENVIRONMENT_ID.test(environmentId))
    throw new StartRefusal("environment_id is an id from list_environments.")
  if (model !== undefined && !MODEL_ID.test(model))
    throw new StartRefusal("model is an id from list_models.")
  if (asked.minimal && asked.connectors)
    throw new StartRefusal(
      "A minimal session gets no connectors: leave connectors out (or false), or start it without minimal.",
    )
  const connectors = asked.minimal ? false : asked.connectors
  return {
    repos,
    task,
    title: asked.title?.trim() || taskTitle(task),
    ...(connectors !== undefined ? { connectors } : {}),
    ...(asked.minimal ? { minimal: true } : {}),
    ...(environmentId !== undefined ? { environmentId } : {}),
    ...(model !== undefined ? { model } : {}),
  }
}

/** Refuses anything that is not a GitHub repository. */
export function checkRepos(repos: string[]): void {
  for (const r of repos)
    if (!GITHUB_REPO.test(r))
      throw new StartRefusal(
        `repos holds GitHub repositories as owner/name: ${JSON.stringify(r).slice(0, 80)} is not one.`,
      )
}
