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

# Unexpired at build, so the default login _SYSTEM / SYS works; IRIS copies
# this state into the durable directory on its first start.
RUN iris start IRIS \
 && echo 'do ##class(Security.Users).UnExpireUserPasswords("*") halt' \
    | iris session IRIS -U %SYS \
 && iris stop IRIS quietly

# Durable %SYS: IRIS keeps its databases (the index, Storage.Object) and
# settings in /durable/iris, the volume start.sh mounts. Docker gives a new
# empty volume this directory's owner, irisowner.
USER root
RUN mkdir /durable && chown irisowner:irisowner /durable
USER irisowner
ENV ISC_DATA_DIRECTORY=/durable/iris

# Creates what setup.sql defines and is missing, at every start, so a volume
# from an older image gets new tables too. IRIS has no CREATE INDEX IF NOT
# EXISTS: an index that exists logs SQLCODE -324 and the import goes on.
COPY --chown=irisowner:irisowner setup.sql /home/irisowner/setup.sql
CMD ["--after", "iris session IRIS -U USER '##class(%SYSTEM.SQL.Schema).ImportDDL(\"/home/irisowner/setup.sql\",,\"IRIS\")'"]
