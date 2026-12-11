import { describe, expect, it } from 'vitest';
import { offerIds, offerText } from '../../../src/mount/offer.js';

describe('offerIds', () => {
  it('drops personal, itself and mounted ids, keeps order, dedupes', () =>
    expect(offerIds(['brain-b', 'personal', 'brain-a', 'brain-x', 'brain-b'], 'brain-x', ['brain-a'])).toEqual(['brain-b']));
  it('no links_to is no offer', () => expect(offerIds(undefined, 'brain-x', [])).toEqual([]));
});

describe('offerText', () => {
  it('text for registered and unregistered brains', () =>
    expect(offerText('brain-x', [
      { id: 'brain-a', url: 'u', description: 'Handbook', registered: true },
      { id: 'brain-b', url: null, description: null, registered: false },
    ])).toEqual([
      "brain-x links to brains you haven't mounted: brain-a (Handbook). Mount with: brain-mesh mount brain-a",
      'Not in the registry: brain-b; mount it by its git URL if you know it.',
    ]));
  it('nothing linked, no text', () => expect(offerText('brain-x', [])).toEqual([]));
});
