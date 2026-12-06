import {
  avatarUrl,
  domStatus,
  mediaUrl,
  normalizeComment,
  normalizePost,
  noticeStatus,
  validateCommentId,
  validateId,
  validateUsername,
  WeakElementMap,
  cleanShareUrl,
  stripTranslationParam
} from '../posts/post-model.js';

Object.assign(globalThis, {
  RTPostModel: Object.freeze({
    avatarUrl,
    domStatus,
    mediaUrl,
    normalizeComment,
    normalizePost,
    noticeStatus,
    validateCommentId,
    validateId,
    validateUsername,
    WeakElementMap,
    cleanShareUrl,
    stripTranslationParam
  })
});
