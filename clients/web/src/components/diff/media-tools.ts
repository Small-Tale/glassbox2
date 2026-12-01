import { Blend, Code, Columns2, Info, PanelLeft, PanelRight, Rows2, Split } from 'lucide';

export const mediaModes = [
  { key: 'split', label: 'Side by Side', icon: Columns2, name: 'columns-2' },
  { key: 'stack', label: 'Over and Under', icon: Rows2, name: 'rows-2' },
  { key: 'before', label: 'Before Image', icon: PanelLeft, name: 'panel-left' },
  { key: 'after', label: 'After Image', icon: PanelRight, name: 'panel-right' },
  { key: 'difference', label: 'Difference', icon: Blend, name: 'blend' },
  { key: 'slice', label: 'Slice', icon: Split, name: 'split' },
  { key: 'metadata', label: 'Image Metadata', icon: Info, name: 'info' },
  { key: 'source', label: 'SVG Source', icon: Code, name: 'code' },
] as const;
