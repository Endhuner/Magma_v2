/**
 * A 2xx, de nem-JSON válasz NEM adat.
 *
 * A v3 dokumentált hibája: a Vite SPA-fallbackje (vagy egy félrekonfigurált
 * proxy) az /api-útra is 200-as index.html-t ad — és ha ez sikerként megy át,
 * a ConnectionBanner health-pingje ONLINE-t jelent, miközben egy HTML-lappal
 * beszélget. Az apiFetch-nek ilyenkor dobnia kell.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiFetch } from './apiFetch'

describe('apiFetch — nem-JSON 2xx', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('a 200-as HTML-válaszra ApiError-t dob, INTERNAL kóddal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('<!doctype html><html><body>SPA</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html', 'x-request-id': 'req-html-1' },
          }),
      ),
    )

    const hivas = apiFetch('/health')
    await expect(hivas).rejects.toBeInstanceOf(ApiError)
    await expect(hivas).rejects.toMatchObject({
      code: 'INTERNAL',
      status: 200,
      requestId: 'req-html-1',
    })
  })
})
