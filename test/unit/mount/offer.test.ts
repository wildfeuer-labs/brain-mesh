import { describe, expect, it } from 'vitest';
import { linkedBrains, offerIds, offerText } from '../../../src/mount/offer.js';
import { registryEntry } from '../../helpers/remotes.js';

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
      'Not found in a registry: brain-b; mount it by git URL if you know it.',
    ]));
  it('several unregistered brains are "them"', () =>
    expect(offerText('brain-x', [
      { id: 'brain-b', url: null, description: null, registered: false },
      { id: 'brain-c', url: null, description: null, registered: false },
    ])).toEqual(['Not found in a registry: brain-b, brain-c; mount them by git URL if you know them.']));
  it('nothing linked, no text', () => expect(offerText('brain-x', [])).toEqual([]));
});

describe('linkedBrains', () => {
  it('uses entries already loaded instead of the registry, and adds no warnings', async () =>
    expect(await linkedBrains('no such workspace', ['brain-a', 'brain-b'], { entries: [registryEntry('brain-a')] })).toEqual({
      linked: [
        { id: 'brain-a', url: 'https://github.com/acme/brain-a.git', description: 'The brain-a brain.', registered: true },
        { id: 'brain-b', url: null, description: null, registered: false },
      ],
      warnings: [],
    }));
});
