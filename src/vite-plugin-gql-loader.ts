import { gqlLoader } from './gql-loader.js';

/** Vite GraphQL Loader. */
export const vitePluginGraphqlLoader = () => {
  const graphqlRegex = /\.(?:gql|graphql)$/;

  return {
    name: 'graphql-loader',
    enforce: 'pre' as const,

    transform(source: string, id: string) {
      if (!graphqlRegex.test(id)) {
        return;
      }
      return gqlLoader(source);
    },
  };
};

export default vitePluginGraphqlLoader;
