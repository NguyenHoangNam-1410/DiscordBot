"use strict";

const { moderationStore } = require("./store");
const { createModeration } = require("./service");
const { createPrefixHandler } = require("./prefix");

let instance = null;
function moderationRuntime(logger = null) {
  if (instance) return instance;
  const store = moderationStore();
  const service = createModeration({ store, logger });
  const prefix = createPrefixHandler({ moderation: service, store });
  instance = { store, service, handleMessage: prefix.handle };
  return instance;
}

// Bật bằng MODERATION_MEMBER_EVENTS=true sau khi đã bật Server Members Intent trong Developer Portal.
function memberEventsEnabled(env = process.env) {
  return /^(1|true|yes)$/i.test(env.MODERATION_MEMBER_EVENTS || "");
}

module.exports = { moderationRuntime, memberEventsEnabled };
