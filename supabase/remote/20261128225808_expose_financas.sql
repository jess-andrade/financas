-- This project's existing API schemas were confirmed through the PostgREST endpoint.
alter role authenticator in database postgres set pgrst.db_schemas = 'public, graphql_public, georref, financas';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
