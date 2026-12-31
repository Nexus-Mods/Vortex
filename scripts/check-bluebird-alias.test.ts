import { describe, expect, it } from "vitest";

import { findBluebirdPromiseAliases } from "./check-bluebird-alias.mjs";

describe("findBluebirdPromiseAliases", () => {
  it.each([
    ['import Promise from "bluebird";'],
    ["import Promise from 'bluebird';"],
    ['import type Promise from "bluebird";'],
    ['import Promise, { map } from "bluebird";'],
    ['import * as Promise from "bluebird";'],
    ['import type * as Promise from "bluebird";'],
    ['import { default as Promise } from "bluebird";'],
    ['const Promise = require("bluebird");'],
    ["let Promise = require('bluebird');"],
    ['var Promise = require( "bluebird" );'],
    ['import Promise = require("bluebird");'],
  ])("flags %s", (line) => {
    expect(findBluebirdPromiseAliases(line)).toEqual([1]);
  });

  it.each([
    ['import Bluebird from "bluebird";'],
    ['import * as Bluebird from "bluebird";'],
    ['const Bluebird = require("bluebird");'],
    ['import { map } from "bluebird";'],
    ['import Promise from "promise-polyfill";'],
    ["const p: Promise<void> = Promise.resolve();"],
    ['const PromiseBB = require("bluebird");'],
  ])("allows %s", (line) => {
    expect(findBluebirdPromiseAliases(line)).toEqual([]);
  });

  it("reports the line of a multi-line import", () => {
    const text = [
      'import { x } from "y";',
      "import Promise, {",
      "  map,",
      '} from "bluebird";',
    ].join("\n");
    expect(findBluebirdPromiseAliases(text)).toEqual([2]);
  });
});
