import { identity, item } from '../posts/native-removal';

Object.assign(globalThis, { RTNativeRemoval: Object.freeze({ identity, item }) });
