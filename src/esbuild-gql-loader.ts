import type { Plugin, PluginBuild } from 'esbuild';
import fs from 'fs';
import type {
  DocumentNode,
  FragmentDefinitionNode,
  OperationDefinitionNode,
  SelectionNode,
} from 'graphql';
import path from 'path';
import readline from 'readline';

import { gqlLoader } from './gql-loader.js';

interface GraphQLLoaderPluginOptions {
  filterRegex?: RegExp;
  mapDocumentNode?: (documentNode: DocumentNode) => DocumentNode;
  logger?: any;
}

interface Import {
  absolutePath: string;
  relativePath: string;
}

interface ParsedGraphQLFile {
  body: string;
  filePath: string;
  imports: Import[];
}

const topologicallySortParsedFiles = (
  parsedFiles: ParsedGraphQLFile[],
  cache: Record<string, ParsedGraphQLFile>,
): ParsedGraphQLFile[] => {
  const visitedFiles = new Set();
  const sorted: ParsedGraphQLFile[] = [];

  const visitFile = (file: ParsedGraphQLFile): void => {
    if (visitedFiles.has(file)) return;

    visitedFiles.add(file);

    file.imports.forEach((importFileEntry) => {
      const importedFile = cache[importFileEntry.absolutePath];

      visitFile(importedFile);
    });

    sorted.unshift(file);
  };

  parsedFiles.forEach(visitFile);

  return sorted;
};

type ValidImportCommentPrefix = '#import ' | '# import ';

const parseGraphQLFile = (filePath: string): Promise<ParsedGraphQLFile> =>
  new Promise((resolve) => {
    const readInterface = readline.createInterface({
      input: fs.createReadStream(filePath),
    });
    let body = '';
    const imports: Import[] = [];

    let hasExhaustedImports = false;

    const parseImportAndCapture = (
      importCommentPrefix: ValidImportCommentPrefix,
      line: string,
    ): void => {
      const relativePath = line.replace(importCommentPrefix, '');
      const relativePathWithoutQuotations = relativePath.replace(/"|'/g, '');
      const absolutePath = path.join(
        path.dirname(filePath),
        relativePathWithoutQuotations,
      );
      imports.push({
        absolutePath,
        relativePath,
      });
    };

    readInterface.on('line', (line) => {
      if (line.startsWith('#import ')) {
        parseImportAndCapture('#import ', line);
      } else if (line.startsWith('# import ')) {
        parseImportAndCapture('# import ', line);
      } else if (hasExhaustedImports) {
        body += line + '\n';
      } else if (line[0] !== '#' && line !== '') {
        hasExhaustedImports = true;
        body += line + '\n';
      }
    });

    readInterface.on('close', () => {
      resolve({ body: body.trim(), filePath, imports });
    });
  });

export const generateGraphQLString = (
  entryPointPath: string,
): Promise<string> => {
  const cache: Record<string, ParsedGraphQLFile> = {};
  const parsePromises: Promise<null>[] = [];
  const seenImportPaths = new Set();

  const visitAndParse = (filePath: string): Promise<null> => {
    if (cache[filePath]) return Promise.resolve(null);

    return new Promise((resolve) => {
      parseGraphQLFile(filePath).then((parsedFile) => {
        cache[parsedFile.filePath] = parsedFile;

        parsedFile.imports.forEach((importEntry) => {
          if (!seenImportPaths.has(importEntry.absolutePath)) {
            seenImportPaths.add(importEntry.absolutePath);
            parsePromises.push(visitAndParse(importEntry.absolutePath));
          }
        });

        const nextPromise = parsePromises.shift();
        if (nextPromise) {
          return nextPromise.then(resolve);
        }

        return resolve(null);
      });
    });
  };

  return visitAndParse(entryPointPath).then(() => {
    const files = topologicallySortParsedFiles(Object.values(cache), cache);

    const graphqlString = files.reduce((accumulator, file) => {
      return file.body + '\n\n' + accumulator;
    }, '');

    return graphqlString;
  });
};

const collectAllFragmentReferences = (
  node: OperationDefinitionNode | FragmentDefinitionNode,
  allFragments: Record<string, FragmentDefinitionNode>,
): string[] => {
  const references: string[] = [];

  const handleSelectionNode = (selection: SelectionNode): void => {
    if (selection.kind === 'FragmentSpread') {
      const fragment = allFragments[selection.name.value];
      const innerFragmentReferences = collectAllFragmentReferences(
        fragment,
        allFragments,
      );
      references.push(...innerFragmentReferences, selection.name.value);
    }
  };

  if (node.kind === 'OperationDefinition') {
    node.selectionSet.selections.forEach((selection) => {
      if (selection.kind === 'Field') {
        selection.selectionSet?.selections.forEach(handleSelectionNode);
      }
    });
  } else {
    node.selectionSet.selections.forEach(handleSelectionNode);
  }

  return references;
};

const graphqlLoaderPlugin = (
  options: GraphQLLoaderPluginOptions = {},
) => ({
  name: 'graphql-loader',
  setup(build: PluginBuild): void {
    build.onLoad(
      { filter: options.filterRegex || /\.graphql$|\.gql$/ },
      (args) =>
        generateGraphQLString(args.path).then((graphqlString) => {

          return {
            contents: gqlLoader(graphqlString),
            loader: 'js',
          };
        }),
    );
  },
} as Plugin);

export default graphqlLoaderPlugin;
