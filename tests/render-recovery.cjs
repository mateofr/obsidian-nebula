const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = fs.readFileSync(process.env.NEBULA_SOURCE || path.join(__dirname, "../src/constellation.js"), "utf8")
  .replace(/^import .*;\r?\n/gm, "").replace(/^export /gm, "");
const context = vm.createContext({
  window: { devicePixelRatio: 1 }, console, module: { exports: {} },
  require: () => ({ ItemView: class {}, Plugin: class {} })
});
if (process.env.NEBULA_BUNDLE) {
  vm.runInContext(fs.readFileSync(process.env.NEBULA_BUNDLE,"utf8") + "\nthis.Constellation = Ro;", context);
} else {
  vm.runInContext(source + "\nthis.Constellation = Constellation;", context);
}
function fixture() {
  const calls = [];
  const c = Object.create(context.Constellation.prototype);
  Object.assign(c, {
    doc: { hidden: false }, win: { devicePixelRatio: 1.75 }, opts: {}, s: { quality: "high" },
    el: { isConnected: true, clientWidth: 800, clientHeight: 600, offsetParent: {} },
    renderer: {
      setPixelRatio: n => calls.push(["rendererRatio", n]),
      setSize: (w,h) => calls.push(["rendererSize", w,h])
    },
    composer: {
      setPixelRatio: n => calls.push(["composerRatio", n]),
      setSize: (w,h) => calls.push(["composerSize", w,h])
    },
    camera: { aspect: 1, position: { x: 7 }, updateProjectionMatrix: () => calls.push(["camera"]) },
    controls: { target: { x: 8 }, handleResize: () => calls.push(["controls"]) },
    uniforms: { uScale: { value: 0 } }, dustU: { uScale: { value: 0 } }
  });
  return { c, calls };
}
test("zero-width, zero-height and hidden tabs never overwrite GPU sizes", () => {
  for (const patch of [{clientWidth:0}, {clientHeight:0}, {offsetParent:null}, {isConnected:false}]) {
    const {c,calls} = fixture(); Object.assign(c.el, patch);
    assert.equal(c.resize(), false); assert.deepEqual(calls, []); assert.equal(c._needsResize, true);
  }
  const {c,calls} = fixture(); c.doc.hidden = true;
  assert.equal(c.resize(), false); assert.deepEqual(calls, []);
});
test("each quality synchronises renderer and composer at the owning window DPR", () => {
  const {c,calls} = fixture(); c.win.devicePixelRatio = 3;
  for (const [quality, ratio] of [["fast",1],["high",1.75],["max",2.5]]) {
    c.s.quality = quality; c.requestResize(); c.resize();
    assert.deepEqual(calls.filter(x=>x[0]==="rendererRatio").at(-1), ["rendererRatio",ratio]);
    assert.deepEqual(calls.filter(x=>x[0]==="composerRatio").at(-1), ["composerRatio",ratio]);
  }
});
test("ordinary frames with unchanged dimensions do not reallocate buffers", () => {
  const {c,calls} = fixture(); c.resize(); calls.length = 0;
  assert.equal(c.resize(), true); assert.deepEqual(calls, []);
});
test("resume refreshes canvas even when the dimensions did not change", () => {
  const {c,calls} = fixture(); c.resize(); calls.length = 0;
  c.requestResize(); c.resize();
  assert.ok(calls.some(x=>x[0]==="rendererRatio"));
  assert.ok(calls.some(x=>x[0]==="composerSize"));
  assert.equal(c._needsResize, false);
});
test("hidden-to-visible restores actual dimensions and preserves camera, target and settings", () => {
  const {c,calls} = fixture();
  const camera = c.camera.position, target = c.controls.target, settings = JSON.stringify(c.s);
  c.resize(); c.el.clientWidth = 0; c.resize();
  c.el.clientWidth = 1200; c.el.clientHeight = 700; c.resize();
  assert.deepEqual(calls.filter(x=>x[0]==="rendererSize").at(-1), ["rendererSize",1200,700]);
  assert.equal(c.camera.aspect, 1200/700);
  assert.equal(c.camera.position, camera); assert.equal(c.controls.target, target);
  assert.equal(JSON.stringify(c.s), settings);
});
test("display DPR changes are picked up without changing quality", () => {
  const {c,calls} = fixture(); c.resize(); calls.length = 0; c.win.devicePixelRatio = 1.25; c.resize();
  assert.deepEqual(calls.find(x=>x[0]==="rendererRatio"), ["rendererRatio",1.25]);
  assert.deepEqual(calls.find(x=>x[0]==="composerRatio"), ["composerRatio",1.25]);
});
test("mobile cap and forced-view visibility remain supported", () => {
  const {c} = fixture(); c.opts.mobile = true; c.win.devicePixelRatio = 3;
  assert.equal(c._ratio("high"), 1.25); assert.equal(c._ratio("max"), 2.5);
  c.el.offsetParent = null; c.opts.force = true; assert.equal(c.resize(), true);
  c.el.clientHeight = 0; assert.equal(c.resize(), false);
});

test("canvas sizing leaves CSS dimensions untouched and cannot trigger the scrollbar loop", () => {
  const {c,calls} = fixture();
  let styleWrites = 0;
  c.renderer.setSize = (w,h,updateStyle) => {
    calls.push(["rendererSize",w,h]);
    if (updateStyle !== false) {
      styleWrites++;
      c.el.clientWidth = c.el.clientWidth === 800 ? 788 : 800;
      c.el.clientHeight = c.el.clientHeight === 600 ? 588 : 600;
      c.requestResize();
    }
  };
  for(let frame=0;frame<120;frame++) c.resize();
  assert.equal(styleWrites,0);
  assert.equal(calls.filter(x=>x[0]==="rendererSize").length,1);
  assert.equal(c.el.clientWidth,800);
  assert.equal(c.el.clientHeight,600);
});

test("initial canvas creation also leaves sizing to CSS", () => {
  assert.match(context.Constellation.prototype._build.toString(), /\.setSize\([^,]+,[^,]+,\s*false\)/);
});
