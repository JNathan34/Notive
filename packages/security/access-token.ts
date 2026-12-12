import { jwtVerify, createRemoteJWKSet, type JWTVerifyGetKey } from 'jose'
import * as oauth from 'oauth4webapi'
import { z } from 'zod'

export type Issuer = { issuer: string; resource: string; jwks: string }
export type Identity = { issuer: string; subject: string; client: string; expires: number }
const claim = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[^\p{Cc}]+$/u)
const fields = z.object({
  sub: claim,
  client_id: claim,
  scope: z.string().max(2048),
  exp: z.number().finite(),
  iat: z.number().finite(),
  jti: claim,
})
export const mcpScope = 'vault:mcp'
export function protectedResource(conf: Issuer) {
  return {
    resource: conf.resource,
    authorization_servers: [conf.issuer],
    scopes_supported: [mcpScope],
    bearer_methods_supported: ['header'],
    resource_name: 'Notive vault tools',
  }
}
export async function validateToken(
  token: string,
  conf: Issuer,
  keys: JWTVerifyGetKey,
): Promise<Identity> {
  if (token.length > 12288) throw Error('Invalid token.')
  const { payload } = await jwtVerify(token, keys, {
    algorithms: ['RS256', 'ES256', 'EdDSA'],
    typ: 'at+jwt',
    issuer: conf.issuer,
    audience: conf.resource,
    requiredClaims: ['exp', 'iat', 'sub', 'client_id', 'jti', 'scope'],
    maxTokenAge: 3600,
    clockTolerance: 0,
  })
  const claims = fields.parse(payload)
  if (
    claims.exp <= claims.iat ||
    claims.exp - claims.iat > 3600 ||
    !claims.scope.split(/\s+/).includes(mcpScope)
  )
    throw Error('Incorrect scope or lifetime.')
  return {
    issuer: conf.issuer,
    subject: claims.sub,
    client: claims.client_id,
    expires: claims.exp * 1000,
  }
}
export function verifier(conf: Issuer) {
  const keys = createRemoteJWKSet(new URL(conf.jwks), {
    timeoutDuration: 7000,
    cooldownDuration: 30000,
    cacheMaxAge: 600000,
  })
  let checked = 0
  async function discovery() {
    if (Date.now() - checked < 3600000) return
    const issuer = new URL(conf.issuer)
    let meta: oauth.AuthorizationServer | undefined
    for (const algorithm of ['oauth2', 'oidc'] as const) {
      try {
        const response = await oauth.discoveryRequest(issuer, {
          algorithm,
          signal: AbortSignal.timeout(6000),
        })
        meta = await oauth.processDiscoveryResponse(issuer, response)
        break
      } catch {
        continue
      }
    }
    if (
      !meta ||
      meta.issuer !== conf.issuer ||
      meta.jwks_uri !== conf.jwks ||
      !meta.code_challenge_methods_supported?.includes('S256') ||
      !meta.authorization_endpoint?.startsWith('https://') ||
      !meta.token_endpoint?.startsWith('https://')
    )
      throw Error('Issuer metadata mismatch or missing PKCE support.')
    checked = Date.now()
  }
  return async (token: string) => {
    await discovery()
    return validateToken(token, conf, keys)
  }
}
