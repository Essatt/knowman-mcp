import { createBridge } from './app/bridge'
import { ensureContrast } from './app/ink'
const bridge = createBridge()
;(window as any).testBridge = bridge
;(window as any).testContrast = ensureContrast
void bridge.app.connect()
