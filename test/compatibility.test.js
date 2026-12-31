import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import manifest from '../package.json' with { type: 'json' }

const packages = process.env.EXIM_HOST_PACKAGES
test(
  'DSH admits numeric 0.3.0 RCs and 0.4.0-rc.1 without an exemption',
  { skip: !packages },
  async () => {
    const require = createRequire(
      join(resolve(packages), 'dsh', 'package.json'),
    )
    const { evaluatePluginCompatibility } = await import(
      require.resolve('@deepseek-ai/dsh-app-boot')
    )
    for (const version of [
      '0.3.0-rc.0',
      '0.3.0-rc.1',
      '0.3.0-rc.4',
      '0.3.0-rc.99',
      '0.4.0-rc.1',
    ]) {
      assert.equal(
        evaluatePluginCompatibility(manifest, {}, version),
        undefined,
        version,
      )
    }
    for (const version of [
      '0.3.0-beta.1',
      '0.3.0-rc.beta',
      '0.3.0-rc1',
      '0.3.0',
      '0.3.1-rc.1',
      '0.4.0-rc.0',
      '0.4.0-rc.2',
      '0.4.0',
      '0.4.1-rc.1',
    ]) {
      assert.equal(
        evaluatePluginCompatibility(manifest, {}, version).exempted,
        false,
        version,
      )
    }
  },
)
