// ownerType 解析：明确指定时直接用；否则由各 provider 按 host/owner 在线推断。
// 不写死「某个 owner 一定是用户/组织」，避免误判。

function explicitOwnerType(ownerType) {
  if (ownerType === 'user' || ownerType === 'org') return ownerType
  return ''
}

// exists 探针返回 true/false/null（null=无法判断）：
// 仅一个存在时据此判定；都存在或都无法判断时返回空串，交回调用方回退。
function ownerTypeFromProbe(userExists, orgExists) {
  const user = userExists === true || (userExists === null && orgExists === false)
  const org = orgExists === true || (orgExists === null && userExists === false)
  if (user && !org) return 'user'
  if (org && !user) return 'org'
  return ''
}

function ownerTypeFromUserType(user) {
  if (!user || typeof user !== 'object') return ''
  const type = String(user.type || user.login_type || '').toLowerCase()
  if (type === 'user' || type === 'person') return 'user'
  if (type === 'organization' || type === 'org') return 'org'
  return ''
}

module.exports = { explicitOwnerType, ownerTypeFromProbe, ownerTypeFromUserType }
