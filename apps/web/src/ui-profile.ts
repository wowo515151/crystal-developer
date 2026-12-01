import type { WorkbenchBuildIdentity } from '../../headless/src/project-manifest.ts';
import type { R1WorkbenchOptions } from '../../headless/src/r1-workbench.ts';

// Native build configuration. Neither URL parameters nor imported projects can
// turn on a profile, supply a release identity, or enable test HTTP origins.
declare const __CRYSTAL_RELEASE_IDENTITY__: WorkbenchBuildIdentity | undefined;
declare const __CRYSTAL_R1_ENABLED__: boolean | undefined;
declare const __CRYSTAL_ALLOW_LOOPBACK_TEST__: boolean | undefined;

export function nativeR1Options(): Omit<R1WorkbenchOptions, 'project'> | undefined {
  if (typeof __CRYSTAL_R1_ENABLED__ === 'undefined' || __CRYSTAL_R1_ENABLED__ !== true) return undefined;
  const identity = typeof __CRYSTAL_RELEASE_IDENTITY__ === 'undefined' ? undefined : __CRYSTAL_RELEASE_IDENTITY__;
  if (!identity || !/^[a-f0-9]{40}$/.test(identity.sourceCommit) ||
      !['releaseId', 'sdkVersion', 'runtimeVersion'].every(key => {
        const value = identity[key as keyof WorkbenchBuildIdentity];
        return typeof value === 'string' && value.length > 0 && value.length <= 256;
      })) throw new Error('The native R1 build identity is unavailable.');
  return {
    baseURL: new URL('/crystal-developer/', window.location.href).href,
    identity: Object.freeze({ ...identity }),
    allowLoopbackTestOrigin: typeof __CRYSTAL_ALLOW_LOOPBACK_TEST__ !== 'undefined' && __CRYSTAL_ALLOW_LOOPBACK_TEST__ === true,
  };
}

export function profileURL(profile: 'r0' | 'r1', projectId?: string): string {
  const url = new URL(window.location.href);
  if (profile === 'r1') url.searchParams.set('profile', 'r1');
  else url.searchParams.delete('profile');
  if (projectId) url.searchParams.set('project', projectId);
  else url.searchParams.delete('project');
  return url.href;
}
