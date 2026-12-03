// 运行环境取值的通用helper：集中 env 读取与布尔解析，避免散落在入口编排里。
function env(name) {
  return process.env[name] || ''
}

// 依次取第一个非空环境变量；全空返回空串。
function firstEnv(names) {
  for (const name of names) {
    const value = env(name)
    if (value) return value
  }
  return ''
}

// 布尔解析：0/false/no/off（大小写不敏感）为假，其余非空值为真；空值取默认值。
function truthy(value, defaultValue = false) {
  if (!value) return defaultValue
  return !['0', 'false', 'no', 'off'].includes(value.toLowerCase())
}

module.exports = { env, firstEnv, truthy }
