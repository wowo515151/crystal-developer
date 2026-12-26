// Native-only consumer. A copied artifact cannot stand in for the service-local result.
import { readIssuedCandidateTerminal } from '../../chains/src/candidate-proposal-service.ts';
import { reviewTerminalSourceFit } from '../../candidates/src/terminal-source-fit.ts';

type View = Parameters<typeof reviewTerminalSourceFit>[0];
type SourceContext = Parameters<typeof reviewTerminalSourceFit>[2];

export function reviewIssuedTerminalSourceFit(result:unknown,hypothesisId:string,context:SourceContext) {
  const issued=readIssuedCandidateTerminal(result);
  const entry=issued.outcome as {kind?:string; terminal?:View; executionSHA256?:string;
    definitionSHA256?:string; inputsSHA256?:string;scientificQualification?:boolean};
  if (issued.outcome!==result || entry.kind!=='declared-candidate-terminal-demo' ||
      entry.scientificQualification!==false || !entry.terminal ||
      entry.definitionSHA256!==issued.plan.definitionSHA256 || entry.inputsSHA256!==issued.plan.inputsSHA256 ||
      !entry.executionSHA256 || !/^[a-f0-9]{64}$/.test(entry.executionSHA256))
    throw TypeError('Native terminal result required.');
  const review=reviewTerminalSourceFit(entry.terminal,hypothesisId,context);
  return Object.freeze({executionSHA256:entry.executionSHA256,definitionSHA256:entry.definitionSHA256,
    inputsSHA256:entry.inputsSHA256,identity:'same-service-instance-only',review});
}
