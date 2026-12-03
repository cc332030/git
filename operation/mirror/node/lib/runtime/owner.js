const { MirrorError } = require('../errors')
const { env, firstEnv } = require('./context')

// 各 runner 常见的 owner / repository 环境变量候选，按可信度排序。
const OWNER_ENV_CANDIDATES = [
  'GITHUB_REPOSITORY_OWNER',
  'GITHUB_REPOSITORY',
  'CI_PROJECT_NAMESPACE',
  'GITLAB_USER_LOGIN',
  'CIRCLE_PROJECT_USERNAME',
  'BITBUCKET_WORKSPACE',
  'TRAVIS_REPO_SLUG',
  'CI_REPO_OWNER'
]

const REPOSITORY_ENV_CANDIDATES = [
  'GITHUB_REPOSITORY',
  'CI_PROJECT_NAME',
  'CIRCLE_PROJECT_REPONAME',
  'BITBUCKET_REPO_SLUG',
  'TRAVIS_REPO_SLUG',
  'CI_REPO_NAME'
]

function applyOwnerMap(owner) {
  for (const pair of env('OWNER_MAP').split(',').filter(Boolean)) {
    const index = pair.indexOf('=')
    if (index === -1) continue
    if (pair.slice(0, index) === owner) owner = pair.slice(index + 1)
  }
  return owner
}

// 目标侧 owner/repository：显式值 → runner/自定义变量 → SOURCE 回退。
function currentOwnerRepository(source) {
  let owner = env('OWNER')
  let repository = env('REPOSITORY')

  if (!owner || !repository) {
    const explicitOwnerEnv = env('OWNER_ENV')
    const explicitRepoEnv = env('REPOSITORY_ENV')
    const slug = env('CNB_REPO_SLUG')
    const groupSlug = env('CNB_GROUP_SLUG')
    const repoName = env('CNB_REPO_NAME')
    const slugParts = slug && slug.includes('/') ? slug.split('/') : []

    const runnerOwnerRaw = firstEnv(OWNER_ENV_CANDIDATES)
    const runnerRepoRaw = firstEnv(REPOSITORY_ENV_CANDIDATES)
    const runnerOwner = runnerOwnerRaw.split('/')[0]
    const runnerRepo = runnerRepoRaw.includes('/') ? runnerRepoRaw.split('/').slice(1).join('/') : runnerRepoRaw
    const ownerCandidates = [
      explicitOwnerEnv ? env(explicitOwnerEnv) : '',
      groupSlug,
      slugParts[0],
      runnerOwner,
      source.owner
    ]
    const repoCandidates = [
      explicitRepoEnv ? env(explicitRepoEnv) : '',
      repoName,
      slugParts[1],
      runnerRepo,
      source.repository
    ]

    if (!owner) owner = ownerCandidates.find(Boolean) || ''
    if (!repository) repository = repoCandidates.find(Boolean) || ''
  }

  owner = owner.split('/')[0]
  repository = repository.split('/').slice(-1)[0].replace(/\.git$/, '')
  if (!owner || !repository) throw new MirrorError('unable to determine OWNER/REPOSITORY')

  return { owner: applyOwnerMap(owner), repository }
}

module.exports = { currentOwnerRepository }
