import * as postModel from '../posts/post-model.js';
import { createPostSettings } from '../posts/post-settings.js';

Object.assign(globalThis, { RTPostModel: Object.freeze({ ...postModel, ...createPostSettings() }) });
