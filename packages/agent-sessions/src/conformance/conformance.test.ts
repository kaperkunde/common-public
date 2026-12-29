import { describeBackend } from "./contract"
import { coreOf } from "./contract"
import { fakeHarness } from "./fake"

describeBackend("in memory, every capability", fakeHarness)

describeBackend("in memory, the core alone", () => {
  const h = fakeHarness()
  return { ...h, backend: coreOf(h.backend) }
})
