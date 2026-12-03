const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { MirrorError } = require('../errors')

// 占位符只出现在字符串里，永远不是真实 token。真实值在调用瞬间才解析注入。
const TOKEN_PLACEHOLDER = '${MIRROR_TOKEN}'

// 构造带 access_token 占位符的 query；Gitee/AtomGit 的 API 都走这一形态。
function tokenQuery(params = {}) {
  const pairs = [`access_token=${TOKEN_PLACEHOLDER}`]
  for (const [key, value] of Object.entries(params)) {
    pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
  }
  return pairs.join('&')
}

function resolveToken(env, envName) {
  const token = envName ? env(envName) : ''
  if (!token) throw new MirrorError(`environment variable ${envName || '(unset)'} is empty`)
  return token
}

// 配置里只写「host -> token 环境变量名」的映射，绝不写 token 值。
const MAP_FILE = path.join(os.homedir(), '.mirror', 'credential-map')

function writeCredentials(targets, env) {
  const httpsTargets = targets.filter(target => target.scheme === 'https')
  for (const target of httpsTargets) {
    if (!env(target.tokenVar)) {
      throw new MirrorError(`${target.tokenVar} is required for https target ${target.host}`)
    }
  }
  if (httpsTargets.length === 0) return

  fs.mkdirSync(path.dirname(MAP_FILE), { recursive: true })
  // host<TAB>envName<TAB>username，一行一个目标；没有 token 值。
  const lines = httpsTargets.map(t =>
    `${t.host}\t${t.tokenVar}\t${t.credentialUsername || 'oauth2'}`
  )
  fs.writeFileSync(MAP_FILE, lines.join('\n') + '\n', { mode: 0o600 })

  // helper 脚本从 MAP_FILE 找本次 host 对应的变量名，git 调用瞬间才读取环境变量取值。
  const helperFile = path.join(path.dirname(MAP_FILE), 'credential-helper.sh')
  fs.writeFileSync(helperFile, helperScript, { mode: 0o700 })
  execFileSync('git', ['config', '--global', '--replace-all', 'credential.helper', ''], { stdio: 'ignore' })
  execFileSync('git', ['config', '--global', '--add', 'credential.helper', `!sh '${helperFile}'`], { stdio: 'ignore' })
}

// git credential helper 外部脚本：git 真正需要凭据时才被调用。它从 map 文件拿到 host
// 对应的 token 环境变量名，在调用瞬间读取其值并按 git 标准协议输出。token 不写进文件、
// 不进命令行参数、不进 URL，因此日志和 .git-credentials 都不可能泄露它。
const helperScript = [
  '#!/bin/sh',
  '[ "$1" = get ] || exit 0',
  `map='${MAP_FILE}'`,
  '[ -f "$map" ] || exit 0',
  // 从 git 提供的标准输入读出 host（形如 host=gitee.com）
  'while IFS= read -r line; do',
  '  case "$line" in host=*) host=${line#host=} ;; esac',
  'done',
  '[ -n "$host" ] || exit 0',
  // 在 map 中查该 host 的变量名；用 while 读避免子 shell 丢变量
  `while IFS='	' read -r m_host m_var m_user; do`,
  '  if [ "$m_host" = "$host" ]; then tokenvar="$m_var"; username="$m_user"; fi',
  'done < "$map"',
  '[ -n "$tokenvar" ] || exit 0',
  'eval "token=\\${$tokenvar-}"',
  '[ -n "$token" ] || exit 0',
  'case "$host" in',
  '  *:*) host_port="$host" ;;',
  '  *) host_port="$host:443" ;;',
  'esac',
  "printf 'protocol=https\\nhost=%s\\nusername=%s\\npassword=%s\\n' \\",
  '  "$host_port" "${username:-oauth2}" "$token"'
].join('\n') + '\n'

module.exports = { writeCredentials, resolveToken, TOKEN_PLACEHOLDER, tokenQuery, helperScript, MAP_FILE }
