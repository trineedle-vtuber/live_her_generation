import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(__dirname, '..')

const constants = fs.readFileSync(
  path.join(root, 'src/mulerouter/constants.ts'),
  'utf8',
)
if (!constants.includes('PROMPT_EXTEND')) {
  console.error('Missing PROMPT_EXTEND in mulerouter/constants.ts')
  process.exit(1)
}
if (!/false\s+as\s+const/.test(constants)) {
  console.error('PROMPT_EXTEND must be `false as const`')
  process.exit(1)
}

for (const f of [
  'src/mulerouter/zImageSpicy.ts',
  'src/mulerouter/wan22I2vSpicy.ts',
  'src/mulerouter/wan26Image.ts',
  'src/mulerouter/qwenEditSpicy.ts',
]) {
  const s = fs.readFileSync(path.join(root, f), 'utf8')
  if (!s.includes('PROMPT_EXTEND')) {
    console.error(`Missing PROMPT_EXTEND in ${f}`)
    process.exit(1)
  }
  if (!s.includes('prompt_extend:')) {
    console.error(`Missing prompt_extend in ${f}`)
    process.exit(1)
  }
}

console.log(
  'verify-prompt-extend: OK (Z-Image Spicy, Wan-2.2 I2V Spicy, Wan2.6 I2I, Qwen Image Edit Max use prompt_extend=false)',
)
