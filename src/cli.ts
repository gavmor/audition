#!/usr/bin/env node
if (typeof globalThis.Bun === "undefined") {
  (globalThis as any).Bun = {
    stripANSI: (str: string) => str.replace(/\x1B\[\d+m/g, "")
  };
}

import {main} from "./main"
main()
