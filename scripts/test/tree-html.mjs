// The markup a reply's tree is drawn as by the review viewer, with no page around it.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from 'review-viewer/build/ui.mjs';

export const treeHtml = (tree) => renderToStaticMarkup(createElement(Markdown, { tree })).replace(/^<div>|<\/div>$/g, '');
