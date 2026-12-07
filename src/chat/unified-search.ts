/* Unified local search. Credentials and native history remain in Reddit's page world. */
import { installMethods } from '../core/install-methods';
import { UnifiedSearch } from './unified-search/controller';
import { loadingSkeleton, paths, refreshButton } from './unified-search/helpers';
import { installRoomTools } from './unified-search/room-tools';
import { viewportMethods } from './unified-search/viewport';
import { lifecycleMethods } from './unified-search/lifecycle';
import { layoutMethods } from './unified-search/layout';
import { queryMethods } from './unified-search/query';
import { controlsMethods } from './unified-search/controls';
import { backfillMethods } from './unified-search/backfill';
import { savedSearchMethods } from './unified-search/saved-search';
import { resultModelMethods } from './unified-search/result-model';
import { resultRowsMethods } from './unified-search/result-rows';
import { resultWindowMethods } from './unified-search/result-window';
import { keyboardMethods } from './unified-search/keyboard';
import { filtersMethods } from './unified-search/filters';
import { suggestionsMethods } from './unified-search/suggestions';
import { menusMethods } from './unified-search/menus';
import { navigationMethods } from './unified-search/navigation';
import { dataMethods } from './unified-search/data';

(() => {
  'use strict';
  if ((globalThis.window as (Window & { credentialless?: boolean }) | undefined)?.credentialless === true)
    return;
  Object.assign(paths, {
    unread: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/>',
    request: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m3 7 9 6 9-6"/>',
    alphabetical: '<path d="m3 17 5-12 5 12M5 13h6M16 5h5l-5 12h5"/>',
    image:
      '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-6 5 7"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Zm0 0v6h6M8 13h8M8 17h5"/>',
    link: '<path d="m10 13 4-4m-5 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"/>',
    video: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3Z"/>',
    audio:
      '<path d="M9 17V5l11-2v12M9 9l11-2"/><ellipse cx="6" cy="17" rx="3" ry="3"/><ellipse cx="17" cy="15" rx="3" ry="3"/>'
  });
  installMethods(
    UnifiedSearch,
    viewportMethods,
    lifecycleMethods,
    layoutMethods,
    queryMethods,
    controlsMethods,
    backfillMethods,
    savedSearchMethods,
    resultModelMethods,
    resultRowsMethods,
    resultWindowMethods,
    keyboardMethods,
    filtersMethods,
    suggestionsMethods,
    menusMethods,
    navigationMethods,
    dataMethods
  );
  installRoomTools(UnifiedSearch);
  UnifiedSearch.createRefreshButton = refreshButton;
  UnifiedSearch.createLoadingSkeleton = loadingSkeleton;
  globalThis.RCSUnifiedSearch = UnifiedSearch as unknown as RCSUnifiedSearchConstructor;
})();
