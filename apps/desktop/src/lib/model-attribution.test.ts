import { describe, expect, it } from 'vitest'

import { modelAttributionLabel, parseModelAttribution } from './model-attribution'

describe('parseModelAttribution', () => {
  it('reads the backend stamp and drops empty optional fields', () => {
    expect(parseModelAttribution({ provider: 'custom', model: 'deepseek-v4.1-flash-eco', base_url: '' })).toEqual({
      provider: 'custom',
      model: 'deepseek-v4.1-flash-eco'
    })
  })

  it('ignores anything without a model', () => {
    expect(parseModelAttribution(null)).toBeNull()
    expect(parseModelAttribution({})).toBeNull()
    expect(parseModelAttribution({ provider: 'custom' })).toBeNull()
    expect(parseModelAttribution('deepseek')).toBeNull()
  })
})

describe('modelAttributionLabel', () => {
  it('names the endpoint host for a custom relay', () => {
    expect(
      modelAttributionLabel({
        provider: 'custom',
        model: 'deepseek-v4.1-flash-eco',
        base_url: 'https://amr-link.open-design.ai/v1'
      })
    ).toBe('amr-link.open-design.ai · deepseek-v4.1-flash-eco')
  })

  it('falls back to the provider slug when no endpoint is known', () => {
    expect(modelAttributionLabel({ provider: 'openai', model: 'gpt-5.6' })).toBe('openai · gpt-5.6')
  })

  it('does not print the bare "custom" selector', () => {
    expect(modelAttributionLabel({ provider: 'custom', model: 'x' })).toBe('x')
  })

  it('needs a model', () => {
    expect(modelAttributionLabel(null)).toBeNull()
    expect(modelAttributionLabel({ model: '' })).toBeNull()
  })
})
