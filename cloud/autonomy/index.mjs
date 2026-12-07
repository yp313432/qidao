import { DurableObject } from "cloudflare:workers";
import worker, { Autonomy } from "./worker.mjs";

export class AutonomyObject extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.autonomy = new Autonomy(ctx, env);
  }

  fetch(request) {
    const operation = this.autonomy.fetch(request);
    this.ctx.waitUntil(operation);
    return operation;
  }

  alarm() {
    return this.autonomy.runTimedTask();
  }
}

export default worker;
