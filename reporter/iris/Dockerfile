# InterSystems IRIS Community with a multilingual sentence model, so that
# IRIS computes the embeddings itself (EMBEDDING columns); see setup.sql.
FROM intersystems/iris-community:2026.3

# CPU-only torch, then sentence-transformers, into IRIS's Python directory.
RUN pip install --no-cache-dir --target /usr/irissys/mgr/python \
      --index-url https://download.pytorch.org/whl/cpu \
      --extra-index-url https://pypi.org/simple \
      torch sentence-transformers

# The model, downloaded once at build time into hfCachePath of setup.sql.
RUN PYTHONPATH=/usr/irissys/mgr/python python3 -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2', cache_folder='/usr/irissys/hf')"

# Every IRIS process that embeds loads its own copy of the model (about
# 850 MB), so the web gateway keeps at most two of them.
RUN sed -i 's/^Minimum_Server_Connections=.*/Minimum_Server_Connections=1\nMaximum_Server_Connections=2/' /usr/irissys/csp/bin/CSP.ini

COPY --chown=irisowner:irisowner setup.sql /tmp/setup.sql
RUN iris start IRIS \
 && printf '%s\n' \
      'do ##class(Security.Users).UnExpireUserPasswords("*")' \
      'zn "USER"' \
      'do $SYSTEM.SQL.Schema.ImportDDL("/tmp/setup.sql",,"IRIS")' \
      'halt' \
    | iris session IRIS -U %SYS \
 && iris stop IRIS quietly
