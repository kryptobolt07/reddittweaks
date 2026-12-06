import '../../extension/redaction-model.js';
import '../../extension/redaction-ui.js';
import { bridgeRead } from '../posts/page-tool-request';

let controller: InstanceType<NonNullable<typeof globalThis.RTRedaction>['Redaction']> | undefined;
globalThis.RTOpenRedaction ||= () => {
  if (!globalThis.RTRedaction) return false;
  controller ||= new globalThis.RTRedaction.Redaction({ observe: false, read: bridgeRead });
  controller.open();
  return true;
};
