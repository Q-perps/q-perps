// Browser stand-in for `jito-ts/dist/sdk/block-engine/types`: the Pyth receiver pulls it only for Jito bundle
// sending (unused here); the real module drags an old web3.js that does not bundle for the browser.
export class Bundle {
  constructor() {
    throw new Error('Jito bundles are not available in the browser');
  }
}
