const { MirrorError } = require('../errors')
const { env } = require('./context')

function githubRefBranch() {
  const ref = env('GITHUB_REF')
  return ref && ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ''
}

// 当前分支：BRANCH → CNB_BRANCH → GITHUB_REF → git 当前分支。
function resolveBranch({ git, log = () => {} }) {
  const branch = env('BRANCH') || env('CNB_BRANCH') || githubRefBranch() || git(['branch', '--show-current'], { allowFailure: true })
  if (!branch) throw new MirrorError('unable to determine current branch, please set BRANCH/CNB_BRANCH')
  log(`BRANCH: ${branch}`)
  return branch
}

module.exports = { resolveBranch, githubRefBranch }
