// SPDX-License-Identifier: Apache-2.0
//
// Third-party AI provider and model names that must never appear in a
// response. Stored base64 encoded so the repository never contains them in
// plain text.

const ENCODED = ["YmVkcm9jaw==", "YW50aHJvcGlj", "Y2xhdWRl", "aGFpa3U=", "c29ubmV0", "b3B1cw==", "a2ltaQ==", "b3BlbmFp", "dXNcLmFudGhyb3BpYw=="];

export const PROVIDER_PATTERN = new RegExp(ENCODED.map((b) => atob(b)).join("|"), "i");

/** A provider name and a model id, for injecting into fake upstream answers. */
export const PROVIDER_TERM = atob("YW50aHJvcGlj");
export const MODEL_ID = atob("dXMuYW50aHJvcGlj");
