const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

function writeHosts(host, env) {
  if (env('HOSTS_MODE') === 'never') return

  let output
  try {
    output = execFileSync('nslookup', [host, env('DNS_SERVER') || '1.1.1.1'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
  } catch {
    return
  }

  const addresses = output.split('\n')
    .filter(line => line.startsWith('Address: '))
    .map(line => line.slice('Address: '.length).trim())
  const ip = addresses[addresses.length - 1]
  if (!ip) return

  try {
    fs.appendFileSync(path.join(os.homedir(), '.hosts'), `${ip} ${host}\n`, 'utf8')
  } catch {
    // best effort
  }
}

module.exports = { writeHosts }
