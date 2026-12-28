import {
  getAllTests,
  runTests,
  formatTestResultsAsText,
} from "@benchristel/taste"
import "./main"
import "./lib/diagnostic"
import "./lib/validated"
import "./multi-target.test"
import "./verbatim-cells.test"

runTests(getAllTests())
  .then(formatTestResultsAsText)
  .then(console.log)
