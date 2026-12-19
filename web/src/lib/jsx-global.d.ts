// React 19 types no longer expose a global JSX namespace; contract.ts still refers to `JSX.Element`.
import type * as React from 'react';
declare global {
  namespace JSX {
    type Element = React.JSX.Element;
    type ElementType = React.JSX.ElementType;
    interface IntrinsicElements extends React.JSX.IntrinsicElements {}
  }
}
export {};
