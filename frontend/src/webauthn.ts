export function base64urlToBuf(input: string): ArrayBuffer {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const b64 = (input + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export function bufToBase64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function prepareCreationOptions(opts: Record<string, any>): PublicKeyCredentialCreationOptions {
  return {
    ...opts,
    challenge: base64urlToBuf(opts.challenge),
    user: {
      ...opts.user,
      id: base64urlToBuf(opts.user.id),
    },
    excludeCredentials: (opts.excludeCredentials || []).map((c: any) => ({
      ...c,
      id: base64urlToBuf(c.id),
    })),
  } as PublicKeyCredentialCreationOptions;
}

export function serializeCreationCredential(cred: PublicKeyCredential): Record<string, any> {
  const resp = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: bufToBase64url(cred.rawId),
    type: cred.type,
    response: {
      attestationObject: bufToBase64url(resp.attestationObject),
      clientDataJSON: bufToBase64url(resp.clientDataJSON),
      transports: typeof resp.getTransports === 'function' ? resp.getTransports() : [],
    },
  };
}

export function prepareRequestOptions(opts: Record<string, any>): PublicKeyCredentialRequestOptions {
  return {
    ...opts,
    challenge: base64urlToBuf(opts.challenge),
    allowCredentials: opts.allowCredentials
      ? opts.allowCredentials.map((c: any) => ({
          ...c,
          id: base64urlToBuf(c.id),
        }))
      : undefined,
  } as PublicKeyCredentialRequestOptions;
}

export function serializeAssertionCredential(cred: PublicKeyCredential): Record<string, any> {
  const resp = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: bufToBase64url(cred.rawId),
    type: cred.type,
    response: {
      authenticatorData: bufToBase64url(resp.authenticatorData),
      clientDataJSON: bufToBase64url(resp.clientDataJSON),
      signature: bufToBase64url(resp.signature),
      userHandle: resp.userHandle ? bufToBase64url(resp.userHandle) : null,
    },
  };
}
