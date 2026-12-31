import assert from "node:assert/strict";
import { test } from "node:test";
import { renameLaunchedList } from "./terminal-app/stores/watchlist";

test("a watchlist saved under the old name keeps its rows and stays selected", () => {
  const saved = {
    lists: { Majors: ["BTCUSDT"], AttentionFi: ["vitalik"] },
    activeList: "AttentionFi",
  };
  const now = renameLaunchedList(saved);
  assert.deepEqual(now.lists, { Loudgap: ["vitalik"], Majors: ["BTCUSDT"] });
  assert.equal(now.activeList, "Loudgap");
});

test("a watchlist that was on another list stays on it", () => {
  const now = renameLaunchedList({ lists: { AttentionFi: [], Mine: ["a"] }, activeList: "Mine" });
  assert.equal(now.activeList, "Mine");
  assert.deepEqual(now.lists.Mine, ["a"]);
});
