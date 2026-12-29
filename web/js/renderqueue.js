// The render queue. Every page render goes through here, one at a time, so only one big canvas exists at once; for a scan
// whose pages take long to unpack, two at a time (`lanes`), each in a worker of its own (pages.js). What is no longer
// waited for is let go, where it is: a page leafed past while it was still being made does not hold up the one in view.

export class RenderQueue {
  constructor() {
    this.jobs = [];
    this.lanes = 1;
    this.running = new Map(); // lane → job
  }
  push(job) {
    // job: { key, priority, ahead?, run: async (lane, job) => any }; a run that can be stopped midway leaves how in
    // `job.stop`, and is given up once `job.gone` is set
    const existing = this.jobs.find((j) => j.key === job.key);
    if (existing) {
      existing.priority = Math.min(existing.priority, job.priority);
      existing.ahead = existing.ahead && job.ahead;
      return existing.promise;
    }
    for (const j of this.running.values())
      if (j.key === job.key && !j.gone) {
        j.ahead = j.ahead && job.ahead;
        return j.promise;
      }
    job.promise = new Promise((res, rej) => {
      job.resolve = res;
      job.reject = rej;
    });
    this.jobs.push(job);
    this.pump();
    return job.promise;
  }
  cancelWhere(pred) {
    this.jobs = this.jobs.filter((j) => {
      if (pred(j)) {
        j.reject(new Error('cancelled'));
        return false;
      }
      return true;
    });
    // one already at work is told to stop where it is: its lane is let go as soon as it has
    for (const j of this.running.values()) {
      if (j.gone || !pred(j)) continue;
      j.gone = true;
      if (j.stop) j.stop();
      j.reject(new Error('cancelled'));
    }
  }
  pump() {
    while (this.jobs.length && this.running.size < this.lanes) {
      this.jobs.sort((a, b) => a.priority - b.priority);
      const job = this.jobs.shift();
      let lane = 0;
      while (this.running.has(lane)) lane++;
      this.running.set(lane, job);
      this.work(job, lane);
    }
  }
  async work(job, lane) {
    try {
      job.resolve(await job.run(lane, job));
    } catch (e) {
      job.reject(e);
    }
    // yield to the frame loop between renders
    await new Promise((r) => setTimeout(r, 0));
    this.running.delete(lane);
    this.pump();
  }
}

export const renderQueue = new RenderQueue();
