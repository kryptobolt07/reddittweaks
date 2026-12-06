import { identity, item, listing, ownerOK, publicItem, publicListing } from '../posts/native-removal';

Object.assign(globalThis, {
  RTNativeRemoval: Object.freeze({ identity, item, listing, ownerOK, publicItem, publicListing })
});
