// The synthetic sealed 10-27 run's view model, for the client tests' composed answers: test data only. Frozen as
// JSON from the server's view builder before that builder was deleted (the removal spec §4.4); the page that draws
// it, and this helper with it, go in the removal's next step.
import { readFileSync } from 'node:fs';

export const VIEW_1027 = JSON.parse(readFileSync(new URL('../fixtures/view-1027.json', import.meta.url), 'utf8'));
