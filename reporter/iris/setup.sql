INSERT OR UPDATE INTO %Embedding.Config (Name, Configuration, EmbeddingClass, Description)
  VALUES ('minilm', '{"modelName":"sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2","hfCachePath":"/usr/irissys/hf"}', '%Embedding.SentenceTransformers', 'Multilingual MiniLM, 384 dims')
go
CREATE TABLE IF NOT EXISTS Similarity.Report (
  ReportId INTEGER NOT NULL,
  Screen VARCHAR(200),
  Signature VARCHAR(1000),
  Description VARCHAR(4000),
  Errors VARCHAR(4000),
  DescEmb EMBEDDING('minilm', 'Description'),
  ErrorEmb EMBEDDING('minilm', 'Errors'),
  CONSTRAINT ReportKey UNIQUE (ReportId)
)
go
CREATE TABLE IF NOT EXISTS Similarity.DocumentChunk (
  ChunkId INTEGER NOT NULL,
  DocumentId INTEGER NOT NULL,
  Text VARCHAR(4000),
  TextEmb EMBEDDING('minilm', 'Text'),
  CONSTRAINT ChunkKey UNIQUE (ChunkId)
)
go
CREATE INDEX DocumentIdx ON Similarity.DocumentChunk (DocumentId)
go
CREATE TABLE IF NOT EXISTS Storage.Object (
  ObjectKey VARCHAR(400) COLLATE %EXACT NOT NULL,
  Part INTEGER NOT NULL,
  Data LONGVARBINARY,
  CONSTRAINT ObjectPart PRIMARY KEY (ObjectKey, Part)
)
go
