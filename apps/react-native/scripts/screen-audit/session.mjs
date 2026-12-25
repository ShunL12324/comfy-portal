// Screen audit and navigation measurements use the exact same setup and cleanup as the six e2e flows.
import { prepareFixture, restoreFixture, seededIds, seedFixture, waitForFixtureStores } from '../e2e/fixture.mjs';
import { checkPorts } from './seed.mjs';

// Runs inside the verified simulator. Do not export credentials, graphs or unrelated connection names.
function records(A, studio, ports, serverIds) {
  const one = (items) => {
    if (items.length !== 1 || !items[0].id) throw new Error('missing or ambiguous local fixture record');
    return items[0].id;
  };
  const servers = A.S.servers().getState().servers;
  const workflow = (name) =>
    one(
      A.S.workflows()
        .getState()
        .workflow.filter((w) => w.serverId === studio && w.name === name),
    );
  const connection = (host) => one(servers.filter((s) => s.host === host && s.port === ports[1]));
  const sid1 = connection('localhost');
  const sid2 = connection('127.0.0.1');
  const local = new Set([studio, sid1, sid2]);
  if (local.size !== 3 || servers.length !== 3 || serverIds?.some((id) => !local.has(id)))
    throw new Error('unexpected connections in the local fixture');
  return {
    sid0: studio,
    sid1,
    sid2,
    wid0: workflow('Lighthouse SDXL + Upscale'),
    harbour: workflow('Harbour 50 nodes · subgraphs'),
  };
}

export class LocalSession {
  constructor(sim, ports) {
    checkPorts(ports);
    this.sim = { udid: sim.udid };
    this.ports = ports;
  }

  async checkStores(app) {
    await waitForFixtureStores(app, this.sim);
    // Saved environments can be present even on an otherwise empty installation. These tools visit the
    // environment list and may capture titles, so they require the isolated example library as well.
    const examplesOnly = await app.eval(
      'globalThis.__audit.S.env().getState().environments.every((item) => !!item.exampleId)',
    );
    if (!examplesOnly) throw new Error('saved environments found, use an isolated fixture');
  }

  async start(app, seed) {
    if (seed) {
      await this.checkStores(app);
      this.fixture = await prepareFixture(app, this.ports);
      await seedFixture(app, this.fixture);
    }
    return this.verify(app);
  }

  async verify(app) {
    await this.checkStores(app);
    const { SERVER_ID } = await seededIds(app, this.ports, this.fixture);
    const args = JSON.stringify([SERVER_ID, this.ports, this.fixture?.serverIds]);
    const ids = await app.eval(`(${records})(globalThis.__audit, ...${args})`);
    if (this.ids && Object.keys(this.ids).some((key) => this.ids[key] !== ids[key]))
      throw new Error('the local fixture changed during the run');
    this.ids = ids;
    return ids;
  }

  // --no-seed borrows the examples. Even a failed preflight must never acquire cleanup rights.
  async finish(app) {
    if (!this.fixture) return;
    await waitForFixtureStores(app, this.sim);
    const message = await restoreFixture(app, this.fixture);
    this.fixture = undefined;
    return message;
  }
}
