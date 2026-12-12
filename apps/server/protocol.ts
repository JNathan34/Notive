import { RequestError } from '../../packages/providers/http.ts'
export const api = '/api/v1'
export const invalid = (status = 401) =>
  new RequestError(status, status === 401 ? 'Sign in to continue.' : 'Access denied.')
