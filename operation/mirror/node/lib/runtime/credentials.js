const fs = require('fs')
const os = require('os')
const path = require('path')
const { git } = require('./git')

function writeCredentials(targets, env) {
  const httpsTargets = targets.filter(target => target.scheme === 'https')
  if (httpsTargets.length === 0) return

  const credentialFile = path.join(os.homedir(), '.git-credentials')
  fs.mkdirSync(path.dirname(credentialFile), { recursive: true })
  fs.writeFileSync(credentialFile, '', { mode: 0o600 })

  for (const target of httpsTargets) {
    const token = env(target.tokenVar)
    if (!token) throw new Error(`${target.tokenVar} is required for https target ${target.host}`)
    fs.appendFileSync(credentialFile, `https://${target.owner}:${token}@${target.host}\n`, { mode: 0o600 })
  }

  git(['config', '--global', 'credential.helper', `store --file=${credentialFile}`])
}

module.exports = { writeCredentials }
