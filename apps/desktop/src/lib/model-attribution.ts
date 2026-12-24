/**
 * Which route produced an assistant reply (provider slug, model id, endpoint), stamped per row by
 * the backend in ``display_metadata.model_attribution``.
 *
 * Per row, not per session: a mid-session model switch must not relabel earlier answers.
 */
export type ModelAttribution = {
  model: string
  provider?: string
  base_url?: string
}

function endpointHost(baseUrl: string | undefined): string {
  const raw = (baseUrl ?? '').trim()
  if (!raw) {
    return ''
  }
  try {
    return new URL(raw.includes('://') ? raw : `http://${raw}`).hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}

/** Parse the metadata bag value; anything without a model is ignored. */
export function parseModelAttribution(raw: unknown): ModelAttribution | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const value = raw as Record<string, unknown>
  const model = typeof value.model === 'string' ? value.model.trim() : ''

  if (!model) {
    return null
  }

  return {
    model,
    ...(typeof value.provider === 'string' && value.provider.trim() ? { provider: value.provider.trim() } : {}),
    ...(typeof value.base_url === 'string' && value.base_url.trim() ? { base_url: value.base_url.trim() } : {})
  }
}

/**
 * Display form: the endpoint host is the most truthful "vendor" for a custom relay; otherwise the
 * provider slug. Always ``<vendor> · <model>``, or just the model when neither is known.
 */
export function modelAttributionLabel(attribution: ModelAttribution | null | undefined): string | null {
  if (!attribution?.model) {
    return null
  }

  const vendor = endpointHost(attribution.base_url) || (attribution.provider ?? '').trim()
  const provider = vendor.toLowerCase() === 'custom' ? '' : vendor

  return provider ? `${provider} · ${attribution.model}` : attribution.model
}
