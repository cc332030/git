// 同步时的强推策略：dev 分支允许强推（压缩提交等场景），主分支及其它分支保持普通 push。
const FORCE_BRANCHES = ['dev']

function isForcePushBranch(branch) {
  return FORCE_BRANCHES.some(prefix => branch === prefix || branch.startsWith(`${prefix}/`))
}

function pushRefspec(branch, options = {}) {
  const args = ['push', '--progress', '--porcelain']
  if (options.force) args.push('--force')
  args.push(options.destination, `HEAD:refs/heads/${branch}`)
  return args
}

function pushTagsArgs(destination, options = {}) {
  const args = ['push', '--progress', '--porcelain']
  if (options.force) args.push('--force')
  args.push(destination, '--tags')
  return args
}

module.exports = { isForcePushBranch, pushRefspec, pushTagsArgs }
