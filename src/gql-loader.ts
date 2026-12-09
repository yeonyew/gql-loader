import gql from 'graphql-tag';
import { EOL } from 'os';
import { ONE_QUERY_FUNCTION_TEMPLATE, UNIQUE_FUNCTION_TEMPLATE } from './gql-loader-snippets.js';

// Takes `source` (the source GraphQL query string)
// and `doc` (the parsed GraphQL document) and tacks on
// the imported definitions.
const expandImports = (source: string) => {
  const lines = source.split(/\r\n|\r|\n/);
  let outputCode = UNIQUE_FUNCTION_TEMPLATE;

  lines.some((line: string) => {
    const result = line.match(/^#\s?import (.+)$/);
    if (result) {
      const [_, importFile] = result;
      const importName = `DOC_${importFile
        .replace(/\.\//g, '')
        .replace(/-/g, '_')
        .replace(/'/g, '')
        .replace('.graphql', '')}`;
      const importHead = `import ${importName} from ${importFile};${EOL}`;
      const parseDocument = importName;
      const appendDefinition = `${importHead}doc.definitions = doc.definitions.concat(unique(${parseDocument}.definitions));`;
      outputCode += appendDefinition + EOL;
    }
    return line.length > 0 && line[0] !== '#';
  });

  return outputCode;
};

export function gqlLoader(source: string) {
  const documentNode = gql`
    ${source}
  `;
  const headerCode = `
const doc = ${JSON.stringify(documentNode)};
doc.loc.source = ${JSON.stringify(documentNode.loc?.source)};
          `;

  let outputCode = '';

  // Allow multiple query/mutation definitions in a file. This parses out dependencies
  // at compile time, and then uses those at load time to create minimal query documents
  // We cannot do the latter at compile time due to how the #import code works.
  const operationCount = documentNode.definitions.reduce((accum, op) => {
    if (op.kind === 'OperationDefinition' || op.kind === 'FragmentDefinition') {
      return accum + 1;
    }

    return accum;
  }, 0);

  if (operationCount < 1) {
    outputCode += `
              export default doc;
            `;
  } else {
    outputCode += ONE_QUERY_FUNCTION_TEMPLATE.replace('\nexport default doc;\n', '');
    const opNames: string[] = [];
    for (const op of documentNode.definitions) {
      if (
        op.kind === 'OperationDefinition' ||
        op.kind === 'FragmentDefinition'
      ) {
        if (!op.name) {
          if (operationCount > 1) {
            throw new Error(
              'Query/mutation names are required for a document with multiple definitions',
            );
          } else {
            continue;
          }
        }

        const opName = op.name.value;
        outputCode += `
export const ${opName} = oneQuery(doc, "${opName}");
                `;
        opNames.push(opName);
      }
    }
    outputCode += `\n\nexport default {\n`;
    outputCode += '...doc,\n';
    opNames.forEach((opName) => {
      outputCode += `${opName},\n`;
    });
    outputCode += `}`;
  }

  const importOutputCode = expandImports(source);

  const allCode =
    headerCode +
    EOL +
    importOutputCode +
    EOL +
    '// output\n' +
    outputCode +
    EOL;

  return allCode;
}
