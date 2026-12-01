import type { Thread } from '../../../components/discussion/discussion-state.js';

export const reviewerThread: Thread = {
  id: 41,
  revision: 1,
  anchor: {
    path: 'review.ts',
    side: 'after',
    revision: 'demo',
    target: { kind: 'line', start: 4, end: 4 },
  },
  origin: { kind: 'reviewer', category: 'style' },
  opening: { author: 'Reviewer', markdown: 'Use the same name in both paths.', attachments: [] },
  replies: [],
};

export const assistantThread: Thread = {
  ...reviewerThread,
  id: 42,
  origin: { kind: 'ai', risk: 'high', tags: ['Risk Analysis', 'Concurrency'] },
  opening: { author: 'Analysis', markdown: 'Check which writer owns the temporary file.', attachments: [] },
};

export const longThread: Thread = {
  ...assistantThread,
  id: 43,
  origin: {
    kind: 'ai',
    risk: 'medium',
    tags: ['Concurrent Revision Updates', 'Reload and Recovery Behavior', 'Persistence Guarantees'],
  },
  opening: {
    author: 'Analysis',
    markdown: 'Review the sequence that preserves the current revision while another operation writes an updated file.',
    attachments: [],
  },
};
