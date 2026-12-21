export { envRelayUrl, inviteLink } from '../network/transport';
import { encodeSignal } from '../network/transport';

/** Short room code derived from the local id. */
export function makeRoomCodeFrom(localId: string): string {
  const cleaned = localId.replace(/[^a-z0-9]/gi, '').toUpperCase();
  return (cleaned + 'RBX00').slice(0, 5);
}

export { encodeSignal };
