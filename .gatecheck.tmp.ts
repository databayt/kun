import { readFileSync } from "fs";
import { evaluateSendGate } from "./src/lib/jobs/send-gate";

const facts = JSON.parse(readFileSync("jobs/facts.json", "utf-8"));
const ids = [
  "372ff0e1-41a8-4915-af83-7dbe6680c7db",
  "f2b6abaa-a39b-4b4a-a4d5-4da70c38bc50",
  "b816ba4d-e3fb-4b06-9fb9-40f41b6c6ef1",
  "9d2c0cbe-2139-4d73-8906-a4d44bc74e72",
  "6825ec19-fe49-4ee2-96be-2fc8eace1d71",
];
for (const id of ids) {
  const req = JSON.parse(
    readFileSync(`jobs/outbox/2026-09-27/${id}.request.json`, "utf-8"),
  );
  const letter = JSON.parse(readFileSync(req.out, "utf-8"));
  const v = evaluateSendGate({
    letter,
    company: req.company,
    role: req.role,
    postingText: req.postingText,
    today: "2026-09-27",
    recentlyContacted: false,
    allowedNumbers: facts.numbers,
    attachment: { exists: true, pages: 1 },
  });
  console.log(
    id.slice(0, 8),
    letter.body.split(/\s+/).filter(Boolean).length,
    JSON.stringify(v),
  );
}
