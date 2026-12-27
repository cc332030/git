const assert = require('node:assert/strict')
const { env, firstEnv, truthy } = require('../../operation/mirror/node/lib/runtime/context')
const { resolveSource } = require('../../operation/mirror/node/lib/runtime/source')
const { resolveBranch, githubRefBranch } = require('../../operation/mirror/node/lib/runtime/branch')
const { currentOwnerRepository } = require('../../operation/mirror/node/lib/runtime/owner')
const { resolveTargets, resolveManageTokenEnv } = require('../../operation/mirror/node/lib/runtime/targets')
const { tokenQuery, TOKEN_PLACEHOLDER } = require('../../operation/mirror/node/lib/runtime/credentials')
const { MirrorError } = require('../../operation/mirror/node/lib/errors')

// 每个用例在自己的 env 快照里运行，避免互相污染。
function withEnv(vars, fn) {
  const saved = {}
  for (const key of Object.keys(vars)) {
    saved[key] = process.env[key]
    if (vars[key] === undefined) delete process.env[key]
    else process.env[key] = vars[key]
  }
  try {
    return fn()
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

async function run() {
  // --- context: env / firstEnv / truthy ---
  withEnv({ CtxEmpty: '', CtxValue: 'v' }, () => {
    assert.equal(env('CtxValue'), 'v')
    assert.equal(env('CtxEmpty'), '')
    assert.equal(env('CtxMissing'), '')
    assert.equal(firstEnv(['CtxEmpty', 'CtxValue', 'CtxMissing']), 'v')
    assert.equal(firstEnv(['CtxEmpty', 'CtxMissing']), '')
  })
  assert.equal(truthy(''), false)
  assert.equal(truthy(undefined, true), true)
  for (const falseValue of ['0', 'false', 'FALSE', 'no', 'OFF']) {
    assert.equal(truthy(falseValue, true), false, `truthy(${falseValue})`)
  }
  assert.equal(truthy('1', false), true)
  assert.equal(truthy('yes', false), true)

  // --- source: 显式 SOURCE → CNB_REPO_URL_HTTPS → origin；无源报错；解析失败报错 ---
  const sourceArgs = []
  const parseGitUrl = raw => (raw.includes('bad-url') ? null : { owner: 'o', repository: 'r' })
  const sourceGit = args => { sourceArgs.push(args); return 'git@host:good/repo.git' }
  withEnv({ SOURCE: 'https://host/good/repo.git', CNB_REPO_URL_HTTPS: 'https://cnb.cool/cc332030/agent' }, () => {
    const parsed = resolveSource({ parseGitUrl, git: sourceGit })
    assert.deepEqual(parsed, { owner: 'o', repository: 'r' })
    assert.equal(sourceArgs.length, 0, 'explicit SOURCE should not call git')
  })
  withEnv({ SOURCE: undefined, CNB_REPO_URL_HTTPS: 'https://cnb.cool/cc332030/agent' }, () => {
    const parsed = resolveSource({ parseGitUrl, git: sourceGit })
    assert.deepEqual(parsed, { owner: 'o', repository: 'r' })
    assert.equal(sourceArgs.length, 0, 'CNB_REPO_URL_HTTPS should not call git')
  })
  withEnv({ SOURCE: undefined, CNB_REPO_URL_HTTPS: undefined }, () => {
    const parsed = resolveSource({ parseGitUrl, git: sourceGit })
    assert.deepEqual(parsed, { owner: 'o', repository: 'r' })
    assert.deepEqual(sourceArgs, [['remote', 'get-url', 'origin']])
  })
  withEnv({ SOURCE: '', CNB_REPO_URL_HTTPS: '' }, () => {
    assert.throws(
      () => resolveSource({ parseGitUrl, git: () => '' }),
      /SOURCE is empty/
    )
  })
  withEnv({ SOURCE: 'bad-url' }, () => {
    assert.throws(
      () => resolveSource({ parseGitUrl, git: sourceGit }),
      /unsupported SOURCE format/
    )
  })

  // --- branch: BRANCH → CNB_BRANCH → GITHUB_REF → git；GITHUB_REF 只取 heads ---
  assert.equal(githubRefBranch(), '')
  withEnv({ GHREF1: 'refs/heads/feat/x' }, () => {
    const saved = process.env.GITHUB_REF
    process.env.GITHUB_REF = 'refs/heads/feat/x'
    assert.equal(githubRefBranch(), 'feat/x')
    process.env.GITHUB_REF = 'refs/pull/1/merge'
    assert.equal(githubRefBranch(), '')
    if (saved === undefined) delete process.env.GITHUB_REF
    else process.env.GITHUB_REF = saved
  })
  withEnv({ BRANCH: 'main', CNB_BRANCH: 'cnb', GITHUB_REF: 'refs/heads/gh' }, () => {
    let gitCalls = 0
    assert.equal(resolveBranch({ git: () => { gitCalls++; return 'git-branch' } }), 'main')
    assert.equal(gitCalls, 0)
  })
  withEnv({ BRANCH: undefined, CNB_BRANCH: 'cnb', GITHUB_REF: 'refs/heads/gh' }, () => {
    assert.equal(resolveBranch({ git: () => 'git-branch' }), 'cnb')
  })
  withEnv({ BRANCH: undefined, CNB_BRANCH: undefined, GITHUB_REF: 'refs/heads/gh' }, () => {
    assert.equal(resolveBranch({ git: () => 'git-branch' }), 'gh')
  })
  withEnv({ BRANCH: undefined, CNB_BRANCH: undefined, GITHUB_REF: undefined }, () => {
    assert.equal(resolveBranch({ git: () => 'detached' }), 'detached')
    assert.throws(() => resolveBranch({ git: () => '' }), /unable to determine current branch/)
  })

  // --- owner: 显式值 → runner/自定义 → SOURCE 回退 → OWNER_MAP → 规范化 ---
  const source = { owner: 'src-owner', repository: 'src-repo' }
  withEnv({ OWNER: 'team1', REPOSITORY: 'repo1.git' }, () => {
    assert.deepEqual(currentOwnerRepository(source), { owner: 'team1', repository: 'repo1' })
  })
  withEnv({
    OWNER: undefined, REPOSITORY: undefined, OWNER_ENV: undefined, REPOSITORY_ENV: undefined,
    CNB_REPO_SLUG: undefined, CNB_GROUP_SLUG: undefined, CNB_REPO_NAME: undefined,
    GITHUB_REPOSITORY_OWNER: undefined, GITHUB_REPOSITORY: undefined, CI_PROJECT_NAMESPACE: undefined,
    GITLAB_USER_LOGIN: undefined, CIRCLE_PROJECT_USERNAME: undefined, BITBUCKET_WORKSPACE: undefined,
    TRAVIS_REPO_SLUG: undefined, CI_REPO_OWNER: undefined, CI_PROJECT_NAME: undefined,
    CIRCLE_PROJECT_REPONAME: undefined, BITBUCKET_REPO_SLUG: undefined, CI_REPO_NAME: undefined,
    OWNER_MAP: undefined
  }, () => {
    assert.deepEqual(currentOwnerRepository(source), { owner: 'src-owner', repository: 'src-repo' })
  })
  withEnv({
    OWNER: undefined, REPOSITORY: undefined, OWNER_ENV: 'MY_OWNER', REPOSITORY_ENV: 'MY_REPO',
    MY_OWNER: 'custom', MY_REPO: 'custom-repo'
  }, () => {
    assert.deepEqual(currentOwnerRepository(source), { owner: 'custom', repository: 'custom-repo' })
  })
  withEnv({
    OWNER: undefined, REPOSITORY: undefined, OWNER_ENV: undefined, REPOSITORY_ENV: undefined,
    CNB_REPO_SLUG: undefined, CNB_GROUP_SLUG: undefined, CNB_REPO_NAME: undefined,
    GITHUB_REPOSITORY_OWNER: undefined, CI_PROJECT_NAMESPACE: undefined, GITLAB_USER_LOGIN: undefined,
    CIRCLE_PROJECT_USERNAME: undefined, BITBUCKET_WORKSPACE: undefined, TRAVIS_REPO_SLUG: undefined,
    CI_REPO_OWNER: undefined, CI_PROJECT_NAME: undefined, CIRCLE_PROJECT_REPONAME: undefined,
    BITBUCKET_REPO_SLUG: undefined, CI_REPO_NAME: undefined, OWNER_MAP: undefined,
    GITHUB_REPOSITORY: 'gh-org/gh-repo'
  }, () => {
    assert.deepEqual(currentOwnerRepository(source), { owner: 'gh-org', repository: 'gh-repo' })
  })
  withEnv({ OWNER: 'old', REPOSITORY: 'repo', OWNER_MAP: 'old=new,other=x' }, () => {
    assert.deepEqual(currentOwnerRepository(source), { owner: 'new', repository: 'repo' })
  })
  withEnv({
    OWNER: undefined, REPOSITORY: undefined, OWNER_ENV: undefined, REPOSITORY_ENV: undefined,
    CNB_REPO_SLUG: undefined, CNB_GROUP_SLUG: undefined, CNB_REPO_NAME: undefined,
    GITHUB_REPOSITORY_OWNER: undefined, GITHUB_REPOSITORY: undefined, CI_PROJECT_NAMESPACE: undefined,
    GITLAB_USER_LOGIN: undefined, CIRCLE_PROJECT_USERNAME: undefined, BITBUCKET_WORKSPACE: undefined,
    TRAVIS_REPO_SLUG: undefined, CI_REPO_OWNER: undefined, CI_PROJECT_NAME: undefined,
    CIRCLE_PROJECT_REPONAME: undefined, BITBUCKET_REPO_SLUG: undefined, CI_REPO_NAME: undefined,
    OWNER_MAP: undefined
  }, () => {
    assert.throws(
      () => currentOwnerRepository({ owner: '', repository: '' }),
      /unable to determine OWNER\/REPOSITORY/
    )
  })

  // --- targets: parseDestination 补齐默认值 + ownerEnv/repositoryEnv 解析 + 缺变量报错 ---
  const parseDestination = (item, defaults) => ({
    ...item,
    owner: item.owner || '',
    repository: item.repository || '',
    ownerEnv: item.ownerEnv || '',
    repositoryEnv: item.repositoryEnv || '',
    ...defaults
  })
  withEnv({ TargetOwner: 'env-owner', TargetRepo: 'env-repo' }, () => {
    const targets = resolveTargets({
      readDestinations: () => [{ host: 'https://x', tokenEnv: 'T' }],
      parseDestination,
      defaults: { owner: 'def-owner', repository: 'def-repo' }
    })
    assert.equal(targets[0].owner, 'def-owner')
    assert.equal(targets[0].repository, 'def-repo')
  })
  {
    let error
    try {
      resolveTargets({
        readDestinations: () => [{ ownerEnv: 'MISSING_OWNER_VAR' }],
        parseDestination,
        defaults: {}
      })
    } catch (e) { error = e }
    assert.ok(error instanceof MirrorError)
    assert.match(error.message, /MISSING_OWNER_VAR/)
  }
  // resolveManageTokenEnv: manageTokenEnv 优先，回退 tokenVar，都没有则报错
  assert.equal(resolveManageTokenEnv({ manageTokenEnv: 'MANAGE', tokenVar: 'FALLBACK' }), 'MANAGE')
  assert.equal(resolveManageTokenEnv({ tokenVar: 'FALLBACK' }), 'FALLBACK')
  assert.throws(() => resolveManageTokenEnv({}), err => err instanceof MirrorError)

  // --- tokenQuery: 占位符 query + 参数编码 ---
  assert.equal(tokenQuery(), `access_token=${TOKEN_PLACEHOLDER}`)
  assert.equal(
    tokenQuery({ page: '2', q: 'a b&c' }),
    `access_token=${TOKEN_PLACEHOLDER}&page=2&q=a%20b%26c`
  )

  console.log('runtime modules: ok')
}

run().catch(error => { console.error(error); process.exit(1) })
