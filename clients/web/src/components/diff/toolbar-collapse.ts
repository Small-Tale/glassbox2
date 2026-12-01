import { px } from '@kerfjs/ui/css-values';

/**
 * Below this comparison toolbar content width the secondary tools (layout, wrapping, outline, risk, guidance)
 * leave the toolbar and the More Tools menu takes their place, so the closed toolbar stays one row (GB2-8T670B).
 */
export const toolsCollapseBelow = px(560);
